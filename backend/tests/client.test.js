const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { createApp } = require("../src/index");
const { loadEnv } = require("../src/config/env");

describe("serving the web client", () => {
  let distDir;
  let previousDir;

  beforeAll(() => {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "pluma-dist-"));
    fs.writeFileSync(path.join(distDir, "index.html"), "<!doctype html><title>Pluma</title>");
    previousDir = process.env.CLIENT_DIST_DIR;
    process.env.CLIENT_DIST_DIR = distDir;
  });

  afterAll(() => {
    if (previousDir === undefined) delete process.env.CLIENT_DIST_DIR;
    else process.env.CLIENT_DIST_DIR = previousDir;
    fs.rmSync(distDir, { recursive: true, force: true });
  });

  it("serves the client at the root and on client routes", async () => {
    const app = createApp({ ...loadEnv(), NODE_ENV: "development" });
    for (const url of ["/", "/login"]) {
      const res = await request(app).get(url).expect(200);
      expect(res.headers["content-type"]).toMatch(/html/);
      expect(res.text).toContain("<title>Pluma</title>");
    }
  });

  it("leaves API and health routes to the server", async () => {
    const app = createApp({ ...loadEnv(), NODE_ENV: "development" });
    await request(app).get("/health/live").expect(200, { status: "ok" });
    const missing = await request(app).get("/api/does-not-exist").expect(404);
    expect(missing.body).toEqual({ message: "Route not found" });
  });

  it("answers the root with a status when no client is built", async () => {
    const res = await request(createApp()).get("/").expect(200);
    expect(res.body).toMatchObject({ status: "ok" });
  });
});
