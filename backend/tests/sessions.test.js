const request = require("supertest");
const { app } = require("../src/index");
const Session = require("../src/models/Session");
const createRateLimiter = require("../src/middleware/rateLimiter");
const { connectTestDb, disconnectTestDb, clearCollections } = require("./helpers");

const ORIGIN = "http://localhost:3000";
const credentials = { username: "cookie_user", email: "cookie@pluma.test", password: "cookie-password-1" };

const cookieValue = (res, name) => {
  const line = (res.headers["set-cookie"] || []).find(item => item.startsWith(`${name}=`));
  return line ? decodeURIComponent(line.split(";")[0].slice(name.length + 1)) : undefined;
};

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

const signUp = async () => {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/register").set("Origin", ORIGIN).send(credentials).expect(201);
  return { agent, res };
};

describe("cookie sessions", () => {
  it("sets httpOnly cookies and never puts tokens in the body by default", async () => {
    const { res } = await signUp();
    expect(res.body.token).toBeUndefined();
    expect(res.body.refreshToken).toBeUndefined();
    const cookies = res.headers["set-cookie"].join("\n");
    expect(cookies).toMatch(/pluma_at=[^;]+;.*HttpOnly/);
    expect(cookies).toMatch(/pluma_rt=[^;]+;.*Path=\/api\/auth;.*HttpOnly/);
    expect(cookies).toMatch(/SameSite=Lax/);
  });

  it("authenticates API calls with the access cookie", async () => {
    const { agent } = await signUp();
    const profile = await agent.get("/api/auth/profile").expect(200);
    expect(profile.body.email).toBe(credentials.email);
  });

  it("rotates the refresh token and detects reuse of an old one", async () => {
    const { agent, res } = await signUp();
    const first = cookieValue(res, "pluma_rt");
    const refreshed = await agent.post("/api/auth/refresh").set("Origin", ORIGIN).expect(200);
    const second = cookieValue(refreshed, "pluma_rt");
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    expect(refreshed.body.user.email).toBe(credentials.email);

    // Within the grace window a parallel tab may present the old token.
    await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", `pluma_rt=${first}`).expect(200);

    // After the grace window, presenting the old token revokes the session.
    await Session.updateMany({}, { rotatedAt: new Date(Date.now() - 60_000) });
    await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", `pluma_rt=${first}`).expect(401);
    await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", `pluma_rt=${second}`).expect(401);
    const session = await Session.findOne().lean();
    expect(session.revokedReason).toBe("refresh-token-reuse");
  });

  it("logout revokes the session and clears cookies", async () => {
    const { agent } = await signUp();
    const res = await agent.post("/api/auth/logout").set("Origin", ORIGIN).expect(204);
    expect(res.headers["set-cookie"].join("\n")).toMatch(/pluma_rt=;/);
    await agent.post("/api/auth/refresh").set("Origin", ORIGIN).expect(401);
    expect((await Session.findOne().lean()).revokedAt).not.toBeNull();
  });

  it("logout-all signs out every device", async () => {
    const { agent } = await signUp();
    const phone = request.agent(app);
    await phone.post("/api/auth/login").set("Origin", ORIGIN).send({ email: credentials.email, password: credentials.password }).expect(200);
    const list = await agent.get("/api/auth/sessions").expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.filter(item => item.current)).toHaveLength(1);
    await agent.post("/api/auth/logout-all").set("Origin", ORIGIN).expect(200);
    await phone.post("/api/auth/refresh").set("Origin", ORIGIN).expect(401);
  });

  it("changing the password signs out other devices but keeps this one", async () => {
    const { agent, res } = await signUp();
    const phone = request.agent(app);
    await phone.post("/api/auth/login").set("Origin", ORIGIN).send({ email: credentials.email, password: credentials.password }).expect(200);

    await agent.put(`/api/users/${res.body._id}`).set("Origin", ORIGIN).send({ password: "new-password-22" }).expect(400);
    await agent.put(`/api/users/${res.body._id}`).set("Origin", ORIGIN)
      .send({ password: "new-password-22", currentPassword: credentials.password }).expect(200);

    await phone.post("/api/auth/refresh").set("Origin", ORIGIN).expect(401);
    await agent.post("/api/auth/refresh").set("Origin", ORIGIN).expect(200);
    await request(app).post("/api/auth/login").send({ email: credentials.email, password: "new-password-22" }).expect(200);
  });

  it("blocks cookie-authenticated writes from other origins (CSRF)", async () => {
    const { agent } = await signUp();
    await agent.post("/api/books").set("Origin", "https://evil.example").send({ title: "x" }).expect(403);
    await agent.post("/api/books").send({ title: "no origin" }).expect(403);
    await agent.post("/api/books").set("Origin", ORIGIN).send({ title: "Mine" }).expect(201);
  });

  it("still supports bearer tokens for API clients", async () => {
    const res = await request(app).post("/api/auth/register").set("X-Auth-Mode", "bearer").send(credentials).expect(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.refreshToken).toEqual(expect.any(String));
    await request(app).get("/api/auth/profile").set("Authorization", `Bearer ${res.body.token}`).expect(200);
    const refreshed = await request(app).post("/api/auth/refresh").set("X-Auth-Mode", "bearer").send({ refreshToken: res.body.refreshToken }).expect(200);
    expect(refreshed.body.token).toEqual(expect.any(String));
  });
});
