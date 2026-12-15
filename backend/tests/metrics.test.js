const request = require("supertest");
const { app, createApp } = require("../src/index");
const { connectTestDb, disconnectTestDb } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

describe("metrics", () => {
  it("exposes request latency by route pattern, not raw URL", async () => {
    await request(app).get("/api/books/0123456789abcdef01234567").expect(401);
    const res = await request(app).get("/metrics").expect(200);
    expect(res.text).toContain("pluma_http_request_duration_seconds_bucket");
    expect(res.text).toMatch(/route="\/api\/books\/:id"|route="unmatched"/);
    expect(res.text).not.toContain("0123456789abcdef01234567");
    expect(res.text).toContain("pluma_realtime_connections");
    expect(res.text).toContain("pluma_process_cpu");
  });

  it("is hidden in production without a token and guarded with one", async () => {
    const env = { NODE_ENV: "production", MONGO_URI: "mongodb://x", JWT_SECRET: "a".repeat(40), AI_KEYS_ENCRYPTION_SECRET: "b".repeat(40), PUBLIC_URL: "https://pluma.example" };
    const prodApp = createApp(env);
    await request(prodApp).get("/metrics").expect(404);
    process.env.METRICS_TOKEN = "scrape-token-123";
    try {
      await request(prodApp).get("/metrics").expect(401);
      await request(prodApp).get("/metrics").set("Authorization", "Bearer scrape-token-123").expect(200);
    } finally {
      delete process.env.METRICS_TOKEN;
    }
  });
});
