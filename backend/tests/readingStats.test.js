const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");
const User = require("../src/models/User");
const Book = require("../src/models/Book");
const ReadingProgress = require("../src/models/ReadingProgress");
const { dayNumber, recordReadingDay } = require("../src/services/readingStats");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

describe("reading goals, streaks and recap", () => {

  it("counts one streak day per day, continues on consecutive days and resets after a gap", async () => {
    const reader = await registerUser(app);
    const today = dayNumber(0);
    await Promise.all([recordReadingDay(reader.id, 0), recordReadingDay(reader.id, 0)]);
    let stats = (await User.findById(reader.id).lean()).readingStats;
    expect(stats).toMatchObject({ readingStreak: 1, longestStreak: 1, lastReadDay: today });

    await User.updateOne({ _id: reader.id }, { $set: { "readingStats.lastReadDay": today - 1, "readingStats.readingStreak": 6 } });
    await recordReadingDay(reader.id, 0);
    stats = (await User.findById(reader.id).lean()).readingStats;
    expect(stats).toMatchObject({ readingStreak: 7, longestStreak: 7 });

    await User.updateOne({ _id: reader.id }, { $set: { "readingStats.lastReadDay": today - 3 } });
    const summary = await request(app).get("/api/reading/stats/summary?tzOffset=0").set(reader.auth).expect(200);
    expect(summary.body).toMatchObject({ streak: 0, longestStreak: 7 }); // broken streak shows as 0
    await recordReadingDay(reader.id, 0);
    expect((await User.findById(reader.id).lean()).readingStats).toMatchObject({ readingStreak: 1, longestStreak: 7 });
  });

  it("finishing a book counts towards the yearly goal, recap and badges", async () => {
    const reader = await registerUser(app);
    const author = await registerUser(app);
    const make = title => Book.create({ title, userId: author.id, authorName: "Ann", privacy: "public", status: "published", genres: ["mystery"], pages: 100, chapterCount: 1 });
    const [first, second] = await Promise.all([make("First"), make("Second")]);

    await request(app).put("/api/reading/stats/goal").set(reader.auth).send({ books: 0 }).expect(400);
    await request(app).put("/api/reading/stats/goal").set(reader.auth).send({ books: 2 }).expect(200);
    await request(app).put(`/api/reading/${first._id}`).set(reader.auth).send({ chapterIndex: 0, scrollPercent: 100, completed: true, tzOffset: -330 }).expect(200);
    await request(app).put(`/api/reading/${first._id}`).set(reader.auth).send({ chapterIndex: 0, scrollPercent: 100, completed: true }).expect(200); // again: no double count
    let res = await request(app).get("/api/reading/stats/summary").set(reader.auth).expect(200);
    expect(res.body).toMatchObject({ goal: 2, finished: 1, streak: 1 });
    expect(res.body.recap).toMatchObject({ finished: 1, pages: 100, topAuthors: [{ name: "Ann", count: 1 }] });
    expect(res.body.badges.find(b => b.id === "first-book").earned).toBe(true);
    expect(res.body.badges.find(b => b.id === "goal-met").earned).toBe(false);

    await request(app).put(`/api/reading/${second._id}`).set(reader.auth).send({ chapterIndex: 0, scrollPercent: 100, completed: true }).expect(200);
    res = await request(app).get("/api/reading/stats/summary").set(reader.auth).expect(200);
    expect(res.body.finished).toBe(2);
    expect(res.body.badges.find(b => b.id === "goal-met").earned).toBe(true);
    expect(await ReadingProgress.countDocuments({ user: reader.id, completedAt: { $exists: true } })).toBe(2);

    const lastYear = await request(app).get(`/api/reading/stats/summary?year=${new Date().getUTCFullYear() - 1}`).set(reader.auth).expect(200);
    expect(lastYear.body).toMatchObject({ finished: 0, goal: null });
  });
});
