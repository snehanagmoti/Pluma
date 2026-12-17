const express = require("express");
const request = require("supertest");

describe("load shedding", () => {
  afterEach(() => { delete process.env.SHED_MAX_IN_FLIGHT; process.env.LOAD_SHEDDING = "false"; });

  it("answers 503 with Retry-After once too many requests are in flight, but never sheds health checks or sign-in", async () => {
    process.env.SHED_MAX_IN_FLIGHT = "2";
    process.env.LOAD_SHEDDING = "true";
    const { loadShedder, _state } = require("../src/middleware/loadShedder");
    const app = express();
    app.use(loadShedder());
    const release = [];
    app.get("/api/slow", (req, res) => release.push(() => res.json({ ok: true })));
    app.get("/health/live", (req, res) => res.json({ ok: true }));
    app.post("/api/auth/login", (req, res) => res.json({ ok: true }));
    const server = app.listen(0);
    const agent = request(server);

    const slow = [agent.get("/api/slow").then(r => r.status), agent.get("/api/slow").then(r => r.status)];
    for (let i = 0; i < 200 && _state().inFlight < 2; i += 1) await new Promise(resolve => setTimeout(resolve, 5));
    expect(_state().inFlight).toBe(2);
    const shed = await agent.get("/api/slow");
    expect(shed.status).toBe(503);
    expect(shed.headers["retry-after"]).toBe("2");
    await agent.get("/health/live").expect(200);
    await agent.post("/api/auth/login").expect(200);

    release.forEach(done => done());
    expect(await Promise.all(slow)).toEqual([200, 200]);
    expect(_state().inFlight).toBe(0);
    server.close();
  });
});
