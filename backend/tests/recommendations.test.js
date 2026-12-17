const request = require("supertest");
const mongoose = require("mongoose");
const { app } = require("../src/index");
const Book = require("../src/models/Book");
const User = require("../src/models/User");
const LibraryItem = require("../src/models/LibraryItem");
const Interaction = require("../src/models/Interaction");
const { trainItemNeighbors } = require("../src/services/recommender/itemSimilarity");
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
    expect(res.body.strategy).toBe("two-stage-personalized");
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
    expect(second.body.strategy).toBe("two-stage-personalized");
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
    await trainItemNeighbors();
    const res = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    const favourite = res.body.books.find(b => b.title === "Peer favourite");
    const unrelated = res.body.books.find(b => b.title === "Unrelated");
    expect(favourite.recommendation.signals.collaborative).toBe(1);
    expect(unrelated.recommendation.signals.collaborative).toBe(0);
    expect(favourite.recommendation.score).toBeGreaterThan(unrelated.recommendation.score);
    expect(favourite.recommendation.reasons).toContain("Because you liked Shared");
    expect(favourite.recommendation.sources).toContain("neighbors");
  });

  it("surfaces new books from followed authors, even outside the popular pool", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    await User.updateOne({ _id: reader.id }, { $push: { followings: author.id } });
    await makeBooks(author.id, [{ title: "Fresh from a favourite", genres: ["essay"] }]);
    const res = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    const book = res.body.books.find(b => b.title === "Fresh from a favourite");
    expect(book.recommendation.sources).toContain("following");
    expect(book.recommendation.reasons[0]).toBe("New from an author you follow");
  });

  it("tags every served list for impression logging, and accepts batched impressions", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    await makeBooks(author.id, [{ title: "One", genres: ["drama"] }, { title: "Two", genres: ["drama"] }]);
    const res = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    expect(res.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(["control", "treatment"]).toContain(res.body.variant);
    const again = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    expect(again.body.variant).toBe(res.body.variant);
    expect(again.body.requestId).not.toBe(res.body.requestId);

    await request(app).post("/api/recommendations/impressions").set(reader.auth)
      .send({ requestId: res.body.requestId, variant: res.body.variant, items: res.body.books.map(b => b.canonicalId) })
      .expect(202);
    const logged = await Interaction.find({ user: reader.id, event: "impression" }).lean();
    expect(logged).toHaveLength(res.body.books.length);
    expect(logged[0].context).toMatch(new RegExp(`^rec:${res.body.variant}:\\d+$`));
    await request(app).post("/api/recommendations/impressions").set(reader.auth).send({ variant: "x", items: ["nope"] }).expect(400);
  });
});

describe("cold start preferences", () => {
  it("saves picked genres and uses them right away", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    await makeBooks(author.id, [{ title: "Space One", genres: ["sci-fi"] }, { title: "Love One", genres: ["romance"] }]);
    await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    await request(app).put("/api/recommendations/preferences").set(reader.auth).send({ genres: Array(11).fill("x") }).expect(400);
    const saved = await request(app).put("/api/recommendations/preferences").set(reader.auth).send({ genres: ["Sci-Fi", "sci-fi"] }).expect(200);
    expect(saved.body.genres).toEqual(["sci-fi"]);
    const res = await request(app).get("/api/recommendations").set(reader.auth).expect(200);
    expect(res.body.profile.topGenres).toEqual(["sci-fi"]);
    expect(res.body.books[0].title).toBe("Space One");
  });
});

describe("recommender signals and model", () => {
  const { buildAffinities, DISLIKE_THRESHOLD } = require("../src/services/recommender/signals");
  const { variantFor } = require("../src/services/recommender/experiments");
  const DAY = 86400000;

  it("weights stronger signals higher, decays old ones, and marks dismissals as dislikes", () => {
    const now = Date.now();
    const scores = buildAffinities({
      libraryItems: [{ canonicalId: "finished", status: "finished", updatedAt: new Date(now) }],
      interactions: [
        { canonicalId: "opened", event: "open", createdAt: new Date(now) },
        { canonicalId: "old-open", event: "open", createdAt: new Date(now - 120 * DAY) },
        { canonicalId: "dismissed", event: "dismiss", createdAt: new Date(now) },
      ],
    }, now);
    expect(scores.get("finished")).toBeGreaterThan(scores.get("opened"));
    expect(scores.get("old-open")).toBeCloseTo(scores.get("opened") / 4, 5);
    expect(scores.get("dismissed")).toBeLessThanOrEqual(DISLIKE_THRESHOLD);
  });

  it("assigns each reader a stable variant", () => {
    const ids = Array.from({ length: 400 }, () => String(new mongoose.Types.ObjectId()));
    const first = ids.map(variantFor);
    expect(ids.map(variantFor)).toEqual(first);
    const treated = first.filter(v => v === "treatment").length;
    expect(treated).toBeGreaterThan(140);
    expect(treated).toBeLessThan(260);
  });

  it("trains cosine item-item neighbours and drops books that lose their co-readers", async () => {
    const ItemNeighbors = require("../src/models/ItemNeighbors");
    const users = Array.from({ length: 4 }, () => new mongoose.Types.ObjectId());
    const shelf = (user, ids) => LibraryItem.insertMany(ids.map(canonicalId => ({ user, canonicalId, source: "pluma" })));
    await shelf(users[0], ["pluma:a", "pluma:b", "pluma:c"]);
    await shelf(users[1], ["pluma:a", "pluma:b"]);
    await shelf(users[2], ["pluma:a", "pluma:c"]);
    await shelf(users[3], ["pluma:b", "pluma:c"]);
    const stats = await trainItemNeighbors();
    expect(stats.readers).toBe(4);
    const a = await ItemNeighbors.findById("pluma:a").lean();
    expect(a.savers).toBe(3);
    expect(a.neighbors.map(n => n.id).sort()).toEqual(["pluma:b", "pluma:c"]);

    await LibraryItem.deleteMany({ user: { $in: users.slice(1) } });
    await trainItemNeighbors();
    expect(await ItemNeighbors.countDocuments()).toBe(0); // one reader is below the co-reader minimum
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
