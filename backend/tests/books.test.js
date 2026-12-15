const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

describe("book ownership", () => {
  it("lets an author create and edit their book but blocks other users", async () => {
    const author = await registerUser(app);
    const stranger = await registerUser(app);
    const created = await request(app).post("/api/books").set(author.auth)
      .send({ title: "My Novel", genres: ["Fantasy", "fantasy", " Magic "], chapters: [{ title: "One", content: "<p>Hi</p>" }] })
      .expect(201);
    expect(created.body.genres).toEqual(["fantasy", "magic"]);
    expect(created.body.userId).toBe(author.id);

    await request(app).put(`/api/books/${created.body._id}`).set(author.auth).send({ title: "Renamed" }).expect(200);
    const blocked = await request(app).put(`/api/books/${created.body._id}`).set(stranger.auth).send({ title: "Hijacked" });
    expect(blocked.status).toBe(403);
    await request(app).delete(`/api/books/${created.body._id}`).set(stranger.auth).expect(res => expect([403, 404]).toContain(res.status));
  });

  it("ignores fields that are not editable (e.g. userId, views)", async () => {
    const author = await registerUser(app);
    const created = await request(app).post("/api/books").set(author.auth)
      .send({ title: "Safe", userId: "someone-else", views: 999999, addedByCount: 5000 })
      .expect(201);
    expect(created.body.userId).toBe(author.id);
    expect(created.body.views).toBe(0);
    expect(created.body.addedByCount).toBe(0);
  });

  it("returns 400 or 404 for malformed ids instead of crashing", async () => {
    const author = await registerUser(app);
    const res = await request(app).put("/api/books/not-an-id").set(author.auth).send({ title: "x" });
    expect([400, 404]).toContain(res.status);
  });
});
