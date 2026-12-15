// Exercises the Redis-backed paths (shared rate limits and recommendation
// cache) against a real Redis. Runs when TEST_REDIS_URL is set (CI provides one).
const express = require("express");
const request = require("supertest");

const REDIS_URL = process.env.TEST_REDIS_URL;
const describeIfRedis = REDIS_URL ? describe : describe.skip;

describeIfRedis("with Redis", () => {
  let redis;
  let createRateLimiter;
  let cache;

  beforeAll(async () => {
    process.env.REDIS_URL = REDIS_URL;
    jest.isolateModules(() => {
      redis = require("../src/config/redis");
      createRateLimiter = require("../src/middleware/rateLimiter");
      cache = require("../src/services/recommendationCache");
    });
    for (let i = 0; i < 50 && redis.status !== "ready"; i += 1) await new Promise(r => setTimeout(r, 100));
    expect(redis.status).toBe("ready");
    await redis.flushdb();
  });

  afterAll(async () => {
    delete process.env.REDIS_URL;
    if (redis) await redis.quit();
  });

  it("enforces rate limits through Redis with a TTL on every key", async () => {
    const app = express();
    app.use(createRateLimiter(2, 30, { name: "redis-test" }));
    app.get("/", (req, res) => res.json({ ok: true }));
    await request(app).get("/").expect(200);
    await request(app).get("/").expect(200);
    const blocked = await request(app).get("/").expect(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    const keys = await redis.keys("ratelimit:redis-test:*");
    expect(keys).toHaveLength(1);
    expect(await redis.pttl(keys[0])).toBeGreaterThan(0);
  });

  it("stores, reads and invalidates cached recommendations", async () => {
    await cache.set("user-1", "personalized:24", { books: [1, 2] });
    expect(await cache.get("user-1", "personalized:24")).toEqual({ books: [1, 2] });
    expect(await redis.ttl("recs:user-1")).toBeGreaterThan(0);
    await cache.invalidate("user-1");
    expect(await cache.get("user-1", "personalized:24")).toBeNull();
  });
});
