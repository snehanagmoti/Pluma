const request = require("supertest");
const { app } = require("../src/index");
const { connectTestDb, disconnectTestDb } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

describe("health and platform behaviour", () => {
  it("reports liveness and readiness", async () => {
    await request(app).get("/health/live").expect(200, { status: "ok" });
    const ready = await request(app).get("/health/ready").expect(200);
    expect(ready.body).toMatchObject({ status: "ready", database: "connected" });
  });

  it("returns a request id and honours a valid incoming one", async () => {
    const res = await request(app).get("/health/live").set("X-Request-Id", "trace-12345678");
    expect(res.headers["x-request-id"]).toBe("trace-12345678");
    const generated = await request(app).get("/health/live").set("X-Request-Id", "bad id!");
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("sets security headers and hides the framework", async () => {
    const res = await request(app).get("/");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("rejects disallowed CORS origins with 403, not 500", async () => {
    const res = await request(app).get("/api/auth/profile").set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
  });

  it("turns malformed JSON into a 400", async () => {
    const res = await request(app).post("/api/auth/login").set("Content-Type", "application/json").send("{not json");
    expect(res.status).toBe(400);
  });

  it("returns JSON 404 for unknown routes", async () => {
    await request(app).get("/api/does-not-exist").expect(404);
  });
});
