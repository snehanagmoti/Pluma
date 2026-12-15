const request = require("supertest");
const mongoose = require("mongoose");
const { app } = require("../src/index");
const Book = require("../src/models/Book");
const createRateLimiter = require("../src/middleware/rateLimiter");
const { resetCandidatePool } = require("../src/services/recommendationService");
const recommendationCache = require("../src/services/recommendationCache");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  resetCandidatePool();
  recommendationCache.clear();
  await clearCollections();
});

const makeBooks = async (authorId, specs) => Book.insertMany(specs.map((spec, i) => ({
  userId: String(authorId),
  authorName: spec.authorName || `Author ${i}`,
  title: spec.title || `Book ${i}`,
  desc: "A story.",
  genres: spec.genres,
  privacy: "public",
  status: "published",
  views: spec.views ?? 10,
  rating: 4,
  ratingCount: 50,
  chapters: [{ title: "Ch 1", content: "x".repeat(5000) }],
  likes: spec.likes || [],
})));

describe("recommendations", () => {
  it("gives a cold-start user a non-empty, explained list", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    await makeBooks(author.id, [{ genres: ["fantasy"] }, { genres: ["mystery"] }, { genres: ["romance"] }]);
    const res = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    expect(res.body.strategy).toBe("quality-trending-exploration");
    expect(res.body.books.length).toBeGreaterThan(0);
    for (const book of res.body.books) expect(book.recommendation.reasons.length).toBeGreaterThan(0);
  });

  it("personalises after saves, excludes saved books, and never ships chapter text", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const books = await makeBooks(author.id, [
      { title: "Dragon One", genres: ["fantasy"] },
      { title: "Dragon Two", genres: ["fantasy"] },
      { title: "Dragon Three", genres: ["fantasy", "adventure"] },
      { title: "Cold Case", genres: ["mystery"], views: 5000 },
      { title: "Tax Law", genres: ["nonfiction"], views: 5000 },
    ]);
    await request(app).post("/api/library").set(reader.auth).send({ bookId: String(books[0]._id) }).expect(201);
    await request(app).post("/api/library").set(reader.auth).send({ bookId: String(books[1]._id) }).expect(201);

    const res = await request(app).get("/api/recommendations?limit=5").set(reader.auth).expect(200);
    expect(res.body.strategy).toBe("hybrid-personalized-diverse");
    expect(res.body.profile.topGenres).toContain("fantasy");
    const titles = res.body.books.map(b => b.title);
    expect(titles).not.toContain("Dragon One");
    expect(titles).not.toContain("Dragon Two");
    const local = res.body.books.filter(b => !b.isExternal);
    expect(local[0].title).toBe("Dragon Three");
    for (const book of local) {
      expect(book.chapters).toBeUndefined();
      expect(book.storyContext).toBeUndefined();
      expect(book.likes).toBeUndefined();
    }
  });

  it("does not recommend the reader's own books or dismissed books", async () => {
    const reader = await registerUser(app);
    const other = await registerUser(app);
    const [own] = await makeBooks(reader.id, [{ title: "Mine", genres: ["fantasy"] }]);
    const [dismissed] = await makeBooks(other.id, [{ title: "Not for me", genres: ["fantasy"], views: 99999 }]);
    await request(app).post("/api/recommendations/feedback").set(reader.auth)
      .send({ canonicalId: `pluma:${dismissed._id}`, event: "dismiss" }).expect(202);
    const res = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    const ids = res.body.books.map(b => String(b._id));
    expect(ids).not.toContain(String(own._id));
    expect(ids).not.toContain(String(dismissed._id));
  });

  it("validates feedback events", async () => {
    const reader = await registerUser(app);
    await request(app).post("/api/recommendations/feedback").set(reader.auth)
      .send({ canonicalId: "pluma:123", event: "dismiss" }).expect(400);
    await request(app).post("/api/recommendations/feedback").set(reader.auth)
      .send({ canonicalId: `pluma:${new mongoose.Types.ObjectId()}`, event: "hack" }).expect(400);
  });

  it("serves cached results until the library changes, then recomputes", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const books = await makeBooks(author.id, [
      { title: "A", genres: ["fantasy"] }, { title: "B", genres: ["mystery"] }, { title: "C", genres: ["romance"] },
    ]);
    const first = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    expect(first.body.strategy).toBe("quality-trending-exploration");
    await request(app).post("/api/library").set(reader.auth).send({ bookId: String(books[0]._id) }).expect(201);
    const second = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    expect(second.body.strategy).toBe("hybrid-personalized-diverse");
    expect(second.body.books.map(b => b.title)).not.toContain("A");
  });

  it("uses co-reading by similar readers (collaborative signal)", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const peers = await Promise.all([1, 2, 3].map(() => registerUser(app)));
    const books = await makeBooks(author.id, [
      { title: "Shared", genres: ["poetry"] },
      { title: "Peer favourite", genres: ["horror"] },
      { title: "Unrelated", genres: ["horror"] },
    ]);
    for (const peer of peers) {
      await request(app).post("/api/library").set(peer.auth).send({ bookId: String(books[0]._id) }).expect(201);
      await request(app).post("/api/library").set(peer.auth).send({ bookId: String(books[1]._id) }).expect(201);
    }
    await request(app).post("/api/library").set(reader.auth).send({ bookId: String(books[0]._id) }).expect(201);
    const res = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    const favourite = res.body.books.find(b => b.title === "Peer favourite");
    const unrelated = res.body.books.find(b => b.title === "Unrelated");
    expect(favourite.recommendation.signals.collaborative).toBe(1);
    expect(unrelated.recommendation.signals.collaborative).toBe(0);
    expect(favourite.recommendation.score).toBeGreaterThan(unrelated.recommendation.score);
  });
});

describe("library", () => {
  beforeEach(async () => {
    createRateLimiter.resetMemoryStore();
    await clearCollections();
  });

  it("keeps reading status when a book is saved again", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const [book] = await makeBooks(author.id, [{ title: "Keep", genres: ["drama"] }]);
    await request(app).post("/api/library").set(reader.auth).send({ bookId: String(book._id) }).expect(201);
    await request(app).patch(`/api/library/${encodeURIComponent(`pluma:${book._id}`)}`).set(reader.auth).send({ status: "finished" }).expect(200);
    const again = await request(app).post("/api/library").set(reader.auth).send({ bookId: String(book._id) }).expect(201);
    expect(again.body.item.libraryStatus).toBe("finished");
    const refreshed = await Book.findById(book._id).lean();
    expect(refreshed.addedByCount).toBe(1);
  });
});
