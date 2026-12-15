const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const User = require("../src/models/User");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

describe("registration", () => {
  it("creates an account, hashes the password and never returns it", async () => {
    const res = await request(app).post("/api/auth/register").set("X-Auth-Mode", "bearer")
      .send({ username: "ada_l", email: "  Ada@Example.COM ", password: "analytical-engine" })
      .expect(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.email).toBe("ada@example.com");
    expect(res.body.password).toBeUndefined();
    const stored = await User.findOne({ email: "ada@example.com" }).select("+password").lean();
    expect(stored.password).not.toBe("analytical-engine");
    expect(stored.password).toMatch(/^\$2[aby]\$/);
  });

  it.each([
    [{ username: "ab", email: "a@b.co", password: "longenough" }, /Username/],
    [{ username: "bad name!", email: "a@b.co", password: "longenough" }, /Username/],
    [{ username: "okname", email: "not-an-email", password: "longenough" }, /email/i],
    [{ username: "okname", email: "a@b.co", password: "short" }, /8 characters/],
    [{}, /.+/],
  ])("rejects invalid input %#", async (body, message) => {
    const res = await request(app).post("/api/auth/register").send(body).expect(400);
    expect(res.body.message).toMatch(message);
  });

  it("returns 409 for duplicate email (case-insensitive) or username", async () => {
    await registerUser(app, { username: "taken_name", email: "dup@pluma.test" });
    const byEmail = await request(app).post("/api/auth/register").send({ username: "other_name", email: "DUP@pluma.test", password: "longenough1" });
    expect(byEmail.status).toBe(409);
    expect(byEmail.body.message).toMatch(/Email/);
    const byName = await request(app).post("/api/auth/register").send({ username: "taken_name", email: "new@pluma.test", password: "longenough1" });
    expect(byName.status).toBe(409);
    expect(byName.body.message).toMatch(/Username/);
  });

  it("handles concurrent duplicate sign-ups without a 500", async () => {
    const body = { username: "racer", email: "race@pluma.test", password: "longenough1" };
    const results = await Promise.all([1, 2, 3].map(() => request(app).post("/api/auth/register").send(body)));
    const statuses = results.map(r => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);
    expect(await User.countDocuments({ email: "race@pluma.test" })).toBe(1);
  });
});

describe("login", () => {
  it("logs in with correct credentials regardless of email case", async () => {
    const user = await registerUser(app, { email: "login@pluma.test" });
    const res = await request(app).post("/api/auth/login").set("X-Auth-Mode", "bearer").send({ email: "LOGIN@pluma.test", password: user.password }).expect(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.password).toBeUndefined();
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    await registerUser(app, { email: "known@pluma.test" });
    const wrongPassword = await request(app).post("/api/auth/login").send({ email: "known@pluma.test", password: "nope-nope-nope" });
    const unknownEmail = await request(app).post("/api/auth/login").send({ email: "ghost@pluma.test", password: "nope-nope-nope" });
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it("rate-limits repeated attempts against one account", async () => {
    await registerUser(app, { email: "target@pluma.test" });
    const attempts = [];
    for (let i = 0; i < 11; i += 1) {
      attempts.push(await request(app).post("/api/auth/login").send({ email: "target@pluma.test", password: `guess-${i}-xxxx` }));
    }
    expect(attempts.slice(0, 10).every(r => r.status === 401)).toBe(true);
    expect(attempts[10].status).toBe(429);
    expect(Number(attempts[10].headers["retry-after"])).toBeGreaterThan(0);
  });
});

describe("protected routes", () => {
  it("requires a valid token", async () => {
    await request(app).get("/api/auth/profile").expect(401);
    await request(app).get("/api/auth/profile").set("Authorization", "Bearer not-a-jwt").expect(401);
  });

  it("returns the profile without secrets", async () => {
    const user = await registerUser(app);
    const res = await request(app).get("/api/auth/profile").set(user.auth).expect(200);
    expect(res.body.username).toBe(user.username);
    expect(res.body.password).toBeUndefined();
    expect(res.body.googleId).toBeUndefined();
  });
});
