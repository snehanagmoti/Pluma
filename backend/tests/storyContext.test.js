const express = require("express");
const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const { hydrateStoryContext } = require("../src/middleware/storyContext");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

// Runs the middleware as a given user and echoes the hydrated body.
const probe = userId => {
  const mini = express();
  mini.use(express.json({ limit: "2mb" }));
  mini.use((req, res, next) => { req.user = { id: userId }; next(); });
  mini.post("/", hydrateStoryContext, (req, res) => res.json(req.body));
  return mini;
};

describe("AI story context from the database", () => {
  it("loads summaries for every chapter, full text only near the cursor, and overlays the live chapter", async () => {
    const author = await registerUser(app);
    const long = "x".repeat(5000);
    const chapters = Array.from({ length: 6 }, (_, i) => ({ title: `C${i}`, content: `<p>${i}${long}</p>`, summary: i === 0 ? "the start" : "" }));
    const book = (await request(app).post("/api/books").set(author.auth).send({ title: "Long", chapters, storyContext: { tone: "wry" } }).expect(201)).body;

    const res = await request(probe(author.id)).post("/").send({ bookId: book._id, currentChapterIdx: 4, currentChapter: { title: "C4", content: "<p>unsaved typing</p>" } }).expect(200);
    expect(res.body.chapters).toHaveLength(6);
    expect(res.body.chapters[0].summary).toBe("the start");
    expect(res.body.chapters[1].content.length).toBe(1200); // skimmed
    expect(res.body.chapters[3].content.length).toBeGreaterThan(5000); // previous chapter in full
    expect(res.body.chapters[4].content).toBe("<p>unsaved typing</p>"); // live copy wins
    expect(res.body.storyContext.tone).toBe("wry");
  });

  it("refuses other writers' books and passes through requests that send chapters", async () => {
    const author = await registerUser(app);
    const stranger = await registerUser(app);
    const book = (await request(app).post("/api/books").set(author.auth).send({ title: "Mine" }).expect(201)).body;
    await request(probe(stranger.id)).post("/").send({ bookId: book._id }).expect(403);
    const passthrough = await request(probe(stranger.id)).post("/").send({ bookId: book._id, chapters: [{ title: "own" }] }).expect(200);
    expect(passthrough.body.chapters).toEqual([{ title: "own" }]);
  });
});
