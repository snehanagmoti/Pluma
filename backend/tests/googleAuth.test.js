// Google sign-in, with Google's token check replaced by a lookup table.
const mockTokens = new Map();
jest.mock("google-auth-library", () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: jest.fn(async ({ idToken }) => {
      const payload = mockTokens.get(idToken);
      if (!payload) throw new Error("Wrong number of segments");
      return { getPayload: () => payload };
    }),
  })),
}));

process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const User = require("../src/models/User");
const { connectTestDb, disconnectTestDb, clearCollections } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  mockTokens.clear();
  await clearCollections();
});

const ORIGIN = "http://localhost:3000";
const refreshCookie = res => (res.headers["set-cookie"] || []).map(String).find(c => c.startsWith("pluma_rt="))?.split(";")[0].slice("pluma_rt=".length);

const google = (credential, payload) => {
  mockTokens.set(credential, { email_verified: true, name: "Ada Lovelace", picture: "https://example.com/a.png", ...payload });
  return request(app).post("/api/auth/google").set("X-Auth-Mode", "bearer").send({ credential });
};

describe("Google sign-in", () => {
  it("creates an account once and signs the same person back in", async () => {
    const first = await google("t1", { sub: "g-1", email: "Ada@Example.com" }).expect(201);
    expect(first.body).toMatchObject({ email: "ada@example.com", username: "adalovelace", created: true });
    expect(first.body.token).toEqual(expect.any(String));
    expect(first.body.googleId).toBeUndefined();
    const again = await google("t2", { sub: "g-1", email: "ada@example.com" }).expect(200);
    expect(again.body._id).toBe(first.body._id);
    expect(await User.countDocuments()).toBe(1);
  });

  it("rejects bad or unverified credentials without a server error", async () => {
    await request(app).post("/api/auth/google").send({}).expect(400);
    await request(app).post("/api/auth/google").send({ credential: "forged" }).expect(401);
    await google("t3", { sub: "g-2", email: "x@example.com", email_verified: false }).expect(401);
    expect(await User.countDocuments()).toBe(0);
  });

  it("gives a unique username when the name is taken", async () => {
    await google("t4", { sub: "g-3", email: "one@example.com" }).expect(201);
    const second = await google("t5", { sub: "g-4", email: "two@example.com" }).expect(201);
    expect(second.body.username).toMatch(/^adalovelace\d+$/);
  });

  it("links to a password account with the same email and shuts out the old password", async () => {
    const local = await request(app).post("/api/auth/register").set("Origin", ORIGIN)
      .send({ username: "squatter", email: "ada@example.com", password: "registered-first" }).expect(201);
    const oldRefresh = refreshCookie(local);
    expect(oldRefresh).toEqual(expect.any(String));
    const linked = await google("t6", { sub: "g-5", email: "ada@example.com" }).expect(200);
    expect(linked.body._id).toBe(local.body._id);
    // Whoever set that password never proved they own the email.
    const login = await request(app).post("/api/auth/login").send({ email: "ada@example.com", password: "registered-first" }).expect(400);
    expect(login.body.message).toMatch(/Google/);
    // The old session can't be renewed (access tokens lapse within 15 minutes).
    await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", `pluma_rt=${oldRefresh}`).expect(401);
    await request(app).get("/api/auth/profile").set("Authorization", `Bearer ${linked.body.token}`).expect(200);
  });

  it("never moves an email to a different Google account", async () => {
    await google("t7", { sub: "g-6", email: "ada@example.com" }).expect(201);
    await google("t8", { sub: "g-7", email: "ada@example.com" }).expect(409);
  });

  it("handles the same first sign-in arriving twice at once", async () => {
    mockTokens.set("t9", { sub: "g-8", email: "twice@example.com", email_verified: true, name: "Twice" });
    const results = await Promise.all([0, 1, 2].map(() => request(app).post("/api/auth/google").send({ credential: "t9" })));
    expect(results.every(res => res.status === 200 || res.status === 201)).toBe(true);
    expect(await User.countDocuments({ email: "twice@example.com" })).toBe(1);
  });
});
