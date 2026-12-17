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
  let realtime;
  let jobs;
  let jobHandlers;

  beforeAll(async () => {
    process.env.REDIS_URL = REDIS_URL;
    jest.isolateModules(() => {
      redis = require("../src/config/redis");
      createRateLimiter = require("../src/middleware/rateLimiter");
      cache = require("../src/services/recommendationCache");
      realtime = require("../src/realtime");
      jobs = require("../src/jobs/queue");
      jobHandlers = require("../src/jobs/handlers");
    });
    for (let i = 0; i < 50 && redis.status !== "ready"; i += 1) await new Promise(r => setTimeout(r, 100));
    expect(redis.status).toBe("ready");
    await redis.flushdb();
  });

  afterAll(async () => {
    delete process.env.REDIS_URL;
    if (jobs) await jobs.close();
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

  it("delivers a realtime event emitted on one instance to a socket on another", async () => {
    const http = require("http");
    const jwt = require("jsonwebtoken");
    const { io: connect } = require("socket.io-client");
    const servers = [http.createServer(), http.createServer()];
    await Promise.all(servers.map(server => new Promise(resolve => server.listen(0, resolve))));
    const [ioA, ioB] = servers.map(server => realtime.createServer(server));
    const clients = [...await realtime.connectRedisAdapter(ioA), ...await realtime.connectRedisAdapter(ioB)];
    expect(clients).toHaveLength(4);
    const token = jwt.sign({ id: "redis-user" }, process.env.JWT_SECRET, { expiresIn: "5m" });
    const socket = connect(`http://127.0.0.1:${servers[1].address().port}`, { path: "/api/socket.io", transports: ["websocket"], auth: { token }, reconnection: false });
    try {
      await new Promise((resolve, reject) => { socket.on("connect", resolve); socket.on("connect_error", reject); });
      const received = new Promise(resolve => socket.once("notification:new", resolve));
      await new Promise(resolve => setTimeout(resolve, 200)); // let the subscription settle
      ioA.to("user:redis-user").emit("notification:new", { text: "from instance A" });
      expect(await received).toEqual({ text: "from instance A" });
    } finally {
      socket.disconnect();
      await Promise.all([ioA, ioB].map(io => new Promise(resolve => io.close(() => resolve()))));
      await Promise.all(clients.map(client => client.quit().catch(() => undefined)));
      await Promise.all(servers.map(server => new Promise(resolve => server.close(() => resolve()))));
    }
  });

  it("runs queued jobs durably through BullMQ with retries", async () => {
    const seen = [];
    jobHandlers["test.flaky"] = async data => {
      seen.push(data.n);
      if (seen.length === 1) throw new Error("first attempt fails");
      return data.n;
    };
    const accepted = await jobs.enqueue("test.flaky", { n: 7 }, { backoff: { type: "fixed", delay: 50 } });
    expect(accepted.durable).toBe(true);
    jobs.startWorker({ concurrency: 1 });
    for (let i = 0; i < 100 && seen.length < 2; i += 1) await new Promise(r => setTimeout(r, 100));
    expect(seen).toEqual([7, 7]);
    delete jobHandlers["test.flaky"];
  });
});
