const request = require("supertest");
const mongoose = require("mongoose");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const jobs = require("../src/jobs/queue");
const activity = require("../src/services/activityBuffer");
const { createNotifications } = require("../src/utils/notifications");
const Notification = require("../src/models/Notification");
const Book = require("../src/models/Book");
const Chapter = require("../src/models/Chapter");
const Interaction = require("../src/models/Interaction");
const User = require("../src/models/User");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(async () => {
  await jobs.close();
  await disconnectTestDb();
});
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

describe("background jobs (in-process mode, no Redis)", () => {
  it("fans out notifications to large audiences in chunks", async () => {
    const actor = new mongoose.Types.ObjectId();
    const recipients = Array.from({ length: 1201 }, () => new mongoose.Types.ObjectId());
    const result = await createNotifications({ recipients: [...recipients, actor, recipients[0]], actor, type: "channel_post", text: "hi", link: "/groups/x" });
    expect(result.queued).toBe(1201);
    await jobs.drainInline();
    expect(await Notification.countDocuments()).toBe(1201);
    expect(await Notification.countDocuments({ recipient: actor })).toBe(0);
  });

  it("deletes the account immediately and purges its data in the background", async () => {
    const author = await registerUser(app);
    const book = (await request(app).post("/api/books").set(author.auth).send({ title: "Gone soon" }).expect(201)).body;
    await request(app).delete(`/api/users/${author.id}`).set(author.auth).expect(200);
    expect(await User.findById(author.id)).toBeNull();
    await request(app).get("/api/books/mine").set(author.auth).expect(res => expect([200, 401]).toContain(res.status));
    await jobs.drainInline();
    expect(await Book.countDocuments({ userId: author.id })).toBe(0);
    expect(await Chapter.countDocuments({ book: book._id })).toBe(0);
  });

  it("rejects unknown job names", async () => {
    await expect(jobs.enqueue("nope", {})).rejects.toThrow("Unknown job");
  });
});

describe("activity buffer", () => {
  afterEach(() => activity.stop());

  it("sums views into one write per book and batches interactions", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const book = (await request(app).post("/api/books").set(author.auth).send({ title: "Popular" }).expect(201)).body;
    activity.start();
    for (let i = 0; i < 5; i += 1) await request(app).get(`/api/books/${book._id}`).set(reader.auth).expect(200);
    expect((await Book.findById(book._id).lean()).views).toBe(0); // still buffered
    await activity.flush();
    expect((await Book.findById(book._id).lean()).views).toBe(5);
    expect(await Interaction.countDocuments({ event: "view", canonicalId: `pluma:${book._id}` })).toBe(5);
  });
});
