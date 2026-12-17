const http = require("http");
const request = require("supertest");
const { io: connect } = require("socket.io-client");
const { app } = require("../src/index");
const realtime = require("../src/realtime");
const createRateLimiter = require("../src/middleware/rateLimiter");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

let server;
let url;
const sockets = [];

beforeAll(async () => {
  await connectTestDb();
  server = http.createServer(app);
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  await realtime.attach(server, { allowedOrigins: ["https://app.pluma.test"] });
});
afterAll(async () => {
  await realtime.close();
  await new Promise(resolve => server.close(resolve));
  await disconnectTestDb();
});
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});
afterEach(() => {
  while (sockets.length) sockets.pop().disconnect();
});

const open = (options = {}) => new Promise((resolve, reject) => {
  const socket = connect(url, { path: "/api/socket.io", transports: ["websocket"], reconnection: false, forceNew: true, ...options });
  sockets.push(socket);
  socket.on("connect", () => resolve(socket));
  socket.on("connect_error", reject);
});
const next = (socket, event) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`no ${event} event`)), 3000);
  socket.once(event, payload => { clearTimeout(timer); resolve(payload); });
});

describe("realtime", () => {
  it("rejects sockets without a valid token", async () => {
    await expect(open()).rejects.toThrow("unauthorized");
    await expect(open({ auth: { token: "nope" } })).rejects.toThrow("unauthorized");
  });

  it("accepts the session cookie and blocks unknown browser origins", async () => {
    const user = await registerUser(app);
    const cookie = `pluma_at=${user.token}`;
    await expect(open({ extraHeaders: { cookie, origin: "https://app.pluma.test" } })).resolves.toBeTruthy();
    await expect(open({ extraHeaders: { cookie, origin: "https://evil.example" } })).rejects.toBeTruthy();
  });

  it("delivers new messages and typing to the other participant", async () => {
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    const bobSocket = await open({ auth: { token: bob.token } });
    const aliceSocket = await open({ auth: { token: alice.token } });
    const conversation = (await request(app).post("/api/messages/conversations").set(alice.auth).send({ recipientId: bob.id }).expect(200)).body;

    const typing = next(bobSocket, "typing");
    aliceSocket.emit("typing", { conversationId: conversation._id });
    expect(await typing).toEqual({ conversationId: conversation._id, userId: alice.id });

    const incoming = next(bobSocket, "message:new");
    const notified = next(bobSocket, "notification:new");
    await request(app).post(`/api/messages/conversations/${conversation._id}/messages`).set(alice.auth).send({ text: "hello bob" }).expect(201);
    const event = await incoming;
    expect(event.conversationId).toBe(conversation._id);
    expect(event.message.text).toBe("hello bob");
    expect((await notified).type).toBe("message");
  });

  it("does not relay typing for conversations the user is not in", async () => {
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    const mallory = await registerUser(app);
    const conversation = (await request(app).post("/api/messages/conversations").set(alice.auth).send({ recipientId: bob.id }).expect(200)).body;
    const bobSocket = await open({ auth: { token: bob.token } });
    const mallorySocket = await open({ auth: { token: mallory.token } });
    const typing = next(bobSocket, "typing");
    mallorySocket.emit("typing", { conversationId: conversation._id });
    await expect(typing).rejects.toThrow("no typing event");
  });
});
