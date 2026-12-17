const request = require("supertest");
const mongoose = require("mongoose");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const Chapter = require("../src/models/Chapter");
const { splitEmbeddedChapters } = require("../src/services/chapterService");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

const createBook = async (user, body = {}) =>
  (await request(app).post("/api/books").set(user.auth).send({
    title: "Serial",
    chapters: [{ title: "One", content: "<p>first words here</p>" }, { title: "Two", content: "<p>second</p>" }],
    ...body,
  }).expect(201)).body;

describe("chapters collection", () => {
  it("stores chapters separately and returns only an outline with the book", async () => {
    const author = await registerUser(app);
    const book = await createBook(author);
    expect(book.chapterCount).toBe(2);
    expect(await Chapter.countDocuments({ book: book._id })).toBe(2);

    const res = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);
    expect(res.body.chapters.map(c => c.title)).toEqual(["One", "Two"]);
    expect(res.body.chapters[0].content).toBeUndefined();
    expect(res.body.chapters[0].wordCount).toBe(3);

    const chapter = await request(app).get(`/api/books/${book._id}/chapters/${res.body.chapters[0]._id}`).set(author.auth).expect(200);
    expect(chapter.body.content).toBe("<p>first words here</p>");
  });

  it("creates a default chapter for an empty new book", async () => {
    const author = await registerUser(app);
    const book = (await request(app).post("/api/books").set(author.auth).send({ title: "Blank" }).expect(201)).body;
    expect(book.chapters).toHaveLength(1);
    expect(book.chapters[0].title).toBe("Chapter 1");
  });

  it("keeps private chapters private and full-content listing owner-only", async () => {
    const author = await registerUser(app);
    const stranger = await registerUser(app);
    const book = await createBook(author, { asDraft: true });
    const outline = (await request(app).get(`/api/books/${book._id}/chapters`).set(author.auth).expect(200)).body.chapters;
    await request(app).get(`/api/books/${book._id}/chapters`).set(stranger.auth).expect(403);
    await request(app).get(`/api/books/${book._id}/chapters/${outline[0]._id}`).set(stranger.auth).expect(403);

    const full = await request(app).get(`/api/books/${book._id}/chapters?content=1`).set(author.auth).expect(200);
    expect(full.body.chapters[1].content).toBe("<p>second</p>");

    await request(app).put(`/api/books/${book._id}`).set(author.auth).send({ status: "published", privacy: "public" }).expect(200);
    await request(app).get(`/api/books/${book._id}/chapters/${outline[0]._id}`).set(stranger.auth).expect(200);
    await request(app).get(`/api/books/${book._id}/chapters?content=1`).set(stranger.auth).expect(403);
  });

  it("rejects a stale save with 409 instead of overwriting newer work", async () => {
    const author = await registerUser(app);
    const book = await createBook(author);
    const [first] = book.chapters;
    const url = `/api/books/${book._id}/chapters/${first._id}`;

    const tabA = await request(app).patch(url).set(author.auth).send({ content: "<p>tab A</p>", version: 1 }).expect(200);
    expect(tabA.body.version).toBe(2);
    expect(tabA.body.wordCount).toBe(2);

    const tabB = await request(app).patch(url).set(author.auth).send({ content: "<p>tab B</p>", version: 1 }).expect(409);
    expect(tabB.body.chapter.content).toBe("<p>tab A</p>");
    expect(tabB.body.chapter.version).toBe(2);

    await request(app).patch(url).set(author.auth).send({ content: "<p>tab B wins</p>", version: 2 }).expect(200);
    expect((await Chapter.findById(first._id).lean()).content).toBe("<p>tab B wins</p>");
  });

  it("only lets the author change chapters", async () => {
    const author = await registerUser(app);
    const stranger = await registerUser(app);
    const book = await createBook(author);
    const url = `/api/books/${book._id}/chapters/${book.chapters[0]._id}`;
    await request(app).patch(url).set(stranger.auth).send({ content: "x", version: 1 }).expect(403);
    await request(app).delete(url).set(stranger.auth).expect(403);
    await request(app).post(`/api/books/${book._id}/chapters`).set(stranger.auth).send({}).expect(403);
  });

  it("adds, reorders and deletes chapters and keeps the count in step", async () => {
    const author = await registerUser(app);
    const book = await createBook(author);
    const added = await request(app).post(`/api/books/${book._id}/chapters`).set(author.auth).send({}).expect(201);
    expect(added.body.title).toBe("Chapter 3");
    expect(added.body.order).toBe(2);

    const ids = [added.body._id, ...book.chapters.map(c => c._id)];
    const reordered = await request(app).put(`/api/books/${book._id}/chapters/order`).set(author.auth).send({ order: ids }).expect(200);
    expect(reordered.body.chapters.map(c => c._id)).toEqual(ids);
    await request(app).put(`/api/books/${book._id}/chapters/order`).set(author.auth).send({ order: ids.slice(1) }).expect(400);

    await request(app).delete(`/api/books/${book._id}/chapters/${ids[0]}`).set(author.auth).expect(200);
    await request(app).delete(`/api/books/${book._id}/chapters/${ids[1]}`).set(author.auth).expect(200);
    await request(app).delete(`/api/books/${book._id}/chapters/${ids[2]}`).set(author.auth).expect(400); // last one stays
    const mine = await request(app).get("/api/books/mine").set(author.auth).expect(200);
    expect(mine.body[0].chapterCount).toBe(1);
  });

  it("replaces the whole manuscript in one call", async () => {
    const author = await registerUser(app);
    const book = await createBook(author);
    const res = await request(app).put(`/api/books/${book._id}/chapters`).set(author.auth)
      .send({ chapters: [{ title: "A" }, { title: "B" }, { title: "C", content: "<p>c</p>" }] }).expect(200);
    expect(res.body.chapters.map(c => c.title)).toEqual(["A", "B", "C"]);
    expect(await Chapter.countDocuments({ book: book._id })).toBe(3);
  });

  it("deletes chapters with their book", async () => {
    const author = await registerUser(app);
    const book = await createBook(author);
    await request(app).delete(`/api/books/${book._id}`).set(author.auth).expect(200);
    expect(await Chapter.countDocuments({ book: book._id })).toBe(0);
  });

  it("uses the chapter count for reading progress", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const book = await createBook(author);
    const res = await request(app).put(`/api/reading/${book._id}`).set(reader.auth).send({ chapterIndex: 9, scrollPercent: 100 }).expect(200);
    expect(res.body.progress.chapterIndex).toBe(1);
    expect(res.body.progress.completed).toBe(true);
  });
});

describe("legacy chapter migration", () => {
  it("moves embedded chapters out and is safe to run twice", async () => {
    const db = mongoose.connection.db;
    const embeddedId = new mongoose.Types.ObjectId();
    const { insertedId } = await db.collection("books").insertOne({
      userId: "u1", authorName: "Old", title: "Legacy", privacy: "public", status: "published",
      chapters: [{ _id: embeddedId, title: "Old one", content: "<p>a b c</p>" }, { title: "Old two", content: "" }],
    });
    const first = await splitEmbeddedChapters(db);
    expect(first).toEqual({ books: 1, chapters: 2 });
    const book = await db.collection("books").findOne({ _id: insertedId });
    expect(book.chapters).toBeUndefined();
    expect(book.chapterCount).toBe(2);
    const stored = await Chapter.find({ book: insertedId }).sort({ order: 1 }).lean();
    expect(String(stored[0]._id)).toBe(String(embeddedId));
    expect(stored[0].wordCount).toBe(3);

    // Simulate a crash after copying but before the embedded array was removed.
    await db.collection("books").updateOne({ _id: insertedId }, { $set: { chapters: [{ _id: embeddedId, title: "Old one", content: "<p>a b c</p>" }] } });
    await splitEmbeddedChapters(db);
    expect(await Chapter.countDocuments({ book: insertedId })).toBe(2);
  });
});

describe("chapter version history", () => {
  const ChapterRevision = require("../src/models/ChapterRevision");
  const waitForRevisions = async (chapterId, count) => {
    for (let i = 0; i < 50; i += 1) {
      if (await ChapterRevision.countDocuments({ chapter: chapterId }) >= count) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };

  it("keeps at most one autosave revision per interval and restores one (undoably)", async () => {
    const author = await registerUser(app);
    const stranger = await registerUser(app);
    const book = await createBook(author);
    const chapter = book.chapters[0];
    const base = `/api/books/${book._id}/chapters/${chapter._id}`;

    const first = await request(app).patch(base).set(author.auth).send({ content: "<p>draft two</p>", version: 1 }).expect(200);
    expect(first.body).toMatchObject({ version: 2, wordCount: 2, title: "One" });
    expect(first.body.content).toBeUndefined();
    await waitForRevisions(chapter._id, 1);
    await request(app).patch(base).set(author.auth).send({ content: "<p>draft three</p>", version: 2 }).expect(200);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(await ChapterRevision.countDocuments({ chapter: chapter._id })).toBe(1); // within the interval

    const list = await request(app).get(`${base}/revisions`).set(author.auth).expect(200);
    expect(list.body.revisions).toHaveLength(1);
    expect(list.body.revisions[0]).toMatchObject({ version: 1, wordCount: 3 });
    expect(list.body.revisions[0].content).toBeUndefined();
    await request(app).get(`${base}/revisions`).set(stranger.auth).expect(403);

    const revisionId = list.body.revisions[0]._id;
    const full = await request(app).get(`${base}/revisions/${revisionId}`).set(author.auth).expect(200);
    expect(full.body.content).toBe("<p>first words here</p>");

    await request(app).post(`${base}/revisions/${revisionId}/restore`).set(author.auth).send({ version: 1 }).expect(409);
    const restored = await request(app).post(`${base}/revisions/${revisionId}/restore`).set(author.auth).send({ version: 3 }).expect(200);
    expect(restored.body).toMatchObject({ content: "<p>first words here</p>", version: 4 });
    const after = await request(app).get(`${base}/revisions`).set(author.auth).expect(200);
    expect(after.body.revisions[0]).toMatchObject({ version: 3, reason: "restore" }); // the text before the restore

    await request(app).delete(`/api/books/${book._id}`).set(author.auth).expect(200);
    expect(await ChapterRevision.countDocuments({ book: book._id })).toBe(0);
  });
});

describe("scheduled chapter releases", () => {
  const handlers = require("../src/jobs/handlers");
  const jobs = require("../src/jobs/queue");
  const Notification = require("../src/models/Notification");
  const User = require("../src/models/User");

  it("hides a scheduled chapter from readers, then releases it and tells followers and savers once", async () => {
    const author = await registerUser(app);
    const follower = await registerUser(app);
    const saver = await registerUser(app);
    const book = await createBook(author, { privacy: "public", status: "published" });
    await User.updateOne({ _id: author.id }, { $push: { followers: follower.id } });
    await request(app).post("/api/library").set(saver.auth).send({ bookId: book._id }).expect(201);
    const [, second] = book.chapters;
    const base = `/api/books/${book._id}/chapters/${second._id}`;

    const later = new Date(Date.now() + 3600_000).toISOString();
    await request(app).patch(base).set(author.auth).send({ releaseAt: "not a date", version: 1 }).expect(400);
    const scheduled = await request(app).patch(base).set(author.auth).send({ releaseAt: later, version: 1 }).expect(200);
    expect(new Date(scheduled.body.releaseAt).toISOString()).toBe(later);

    const readerView = await request(app).get(`/api/books/${book._id}`).set(follower.auth).expect(200);
    expect(readerView.body.chapters.map(c => c.title)).toEqual(["One"]);
    await request(app).get(base).set(follower.auth).expect(404);
    const authorView = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);
    expect(authorView.body.chapters.map(c => c.title)).toEqual(["One", "Two"]);

    // Nothing is due yet.
    expect((await handlers["chapters.releaseDue"]()).released).toBe(0);

    await Chapter.updateOne({ _id: second._id }, { $set: { releaseAt: new Date(Date.now() - 1000) } });
    expect((await handlers["chapters.releaseDue"]()).released).toBe(1);
    expect((await handlers["chapters.releaseDue"]()).released).toBe(0);
    await jobs.drainInline();
    const notes = await Notification.find({ type: "new_chapter" }).lean();
    expect(notes.map(n => String(n.recipient)).sort()).toEqual([follower.id, saver.id].sort());
    expect(notes[0].text).toBe("New chapter of Serial: Two");
    await request(app).get(base).set(follower.auth).expect(200);
  });
});

describe("writer analytics", () => {
  const ReadingProgress = require("../src/models/ReadingProgress");
  const { clearAnalyticsCache } = require("../src/services/bookAnalytics");

  it("reports reach and drop-off per chapter to the author only", async () => {
    clearAnalyticsCache();
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const book = await createBook(author, {
      privacy: "public",
      status: "published",
      chapters: [{ title: "A", content: "<p>a</p>" }, { title: "B", content: "<p>b</p>" }, { title: "C", content: "<p>c</p>" }],
    });
    const progress = (furthest, completed = false) => ({ user: new mongoose.Types.ObjectId(), book: book._id, chapterIndex: furthest, completed });
    await ReadingProgress.insertMany([progress(0), progress(0), progress(1), progress(2, true)]);
    await request(app).get(`/api/books/${book._id}`).set(reader.auth).expect(200); // one view

    await request(app).get(`/api/books/${book._id}/analytics`).set(reader.auth).expect(403);
    const res = await request(app).get(`/api/books/${book._id}/analytics`).set(author.auth).expect(200);
    expect(res.body.totals).toMatchObject({ readers: 4, completed: 1, completionRate: 0.25 });
    expect(res.body.chapters.map(c => c.reached)).toEqual([4, 2, 1]);
    expect(res.body.chapters[0].dropOff).toBeCloseTo(0.5);
    expect(res.body.daily).toHaveLength(30);
    expect(res.body.daily.at(-1).views).toBe(1);
  });
});
