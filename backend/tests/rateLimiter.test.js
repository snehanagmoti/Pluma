const express = require("express");
const request = require("supertest");
const createRateLimiter = require("../src/middleware/rateLimiter");

const buildApp = ({ trustProxy = false, user } = {}) => {
  const app = express();
  app.set("trust proxy", trustProxy);
  if (user) app.use((req, res, next) => { req.user = { id: req.headers["x-test-user"] || user }; next(); });
  app.use(createRateLimiter(3, 60, { name: `t-${Math.random()}` }));
  app.get("/", (req, res) => res.json({ ok: true }));
  return app;
};

beforeEach(() => createRateLimiter.resetMemoryStore());

describe("rate limiter", () => {
  it("allows up to the limit then returns 429 with headers", async () => {
    const app = buildApp();
    for (let i = 0; i < 3; i += 1) await request(app).get("/").expect(200);
    const blocked = await request(app).get("/").expect(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect(blocked.headers["ratelimit-remaining"]).toBe("0");
  });

  it("cannot be bypassed by spoofing X-Forwarded-For when no proxy is trusted", async () => {
    const app = buildApp({ trustProxy: false });
    for (let i = 0; i < 3; i += 1) await request(app).get("/").set("X-Forwarded-For", `10.0.0.${i}`).expect(200);
    await request(app).get("/").set("X-Forwarded-For", "10.0.0.99").expect(429);
  });

  it("keys authenticated users separately from each other", async () => {
    const app = buildApp({ user: "default" });
    for (let i = 0; i < 3; i += 1) await request(app).get("/").set("X-Test-User", "alice").expect(200);
    await request(app).get("/").set("X-Test-User", "alice").expect(429);
    await request(app).get("/").set("X-Test-User", "bob").expect(200);
  });
});
