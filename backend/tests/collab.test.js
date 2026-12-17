const http = require("http");
const request = require("supertest");
const Y = require("yjs");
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
  await realtime.attach(server);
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

const open = token => new Promise((resolve, reject) => {
  const socket = connect(url, { path: "/api/socket.io", transports: ["websocket"], reconnection: false, forceNew: true, auth: { token } });
  sockets.push(socket);
  socket.on("connect", () => resolve(socket));
  socket.on("connect_error", reject);
});
const join = (socket, bookId, chapterId) => socket.timeout(3000).emitWithAck("collab:join", { bookId, chapterId });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// A minimal editor: a Y.Doc wired to the socket the way the web client is.
const editor = (socket, chapterId) => {
  const doc = new Y.Doc();
  const text = doc.getText("quill");
  doc.on("update", (update, origin) => {
    if (origin !== "remote") socket.emit("collab:update", { chapterId, update });
  });
  const apply = ({ chapterId: id, update }) => { if (id === chapterId) Y.applyUpdate(doc, new Uint8Array(update), "remote"); };
  socket.on("collab:update", apply);
  socket.on("collab:sync", apply);
  socket.on("collab:peer-joined", ({ chapterId: id, from }) => {
    if (id === chapterId) socket.emit("collab:sync", { chapterId, to: from, update: Y.encodeStateAsUpdate(doc) });
  });
  return { doc, text };
};

const setup = async () => {
  const author = await registerUser(app);
  const coAuthor = await registerUser(app);
  const stranger = await registerUser(app);
  const book = (await request(app).post("/api/books").set(author.auth).send({
    title: "Two Hands", privacy: "private", status: "draft", chapters: [{ title: "One", content: "<p>Hello</p>" }],
  }).expect(201)).body;
  const { body: { chapters } } = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);
  return { author, coAuthor, stranger, book, chapterId: chapters[0]._id };
};

describe("co-authors", () => {
  it("lets a co-author edit chapters but not change privacy or delete the book", async () => {
    const { author, coAuthor, stranger, book, chapterId } = await setup();
    await request(app).post(`/api/books/${book._id}/coauthors`).set(coAuthor.auth).send({ username: stranger.username }).expect(403);
    await request(app).post(`/api/books/${book._id}/coauthors`).set(author.auth).send({ username: coAuthor.username }).expect(201);
    await request(app).post(`/api/books/${book._id}/coauthors`).set(author.auth).send({ username: coAuthor.username }).expect(409);

    const mine = await request(app).get("/api/books/mine").set(coAuthor.auth).expect(200);
    expect(mine.body.map(item => item.title)).toEqual(["Two Hands"]);
    const opened = await request(app).get(`/api/books/${book._id}`).set(coAuthor.auth).expect(200);
    expect(opened.body.viewerRole).toBe("coauthor");
    await request(app).get(`/api/books/${book._id}/chapters?content=1`).set(coAuthor.auth).expect(200);
    await request(app).patch(`/api/books/${book._id}/chapters/${chapterId}`).set(coAuthor.auth).send({ content: "<p>Hello there</p>", version: 1 }).expect(200);

    await request(app).put(`/api/books/${book._id}`).set(coAuthor.auth).send({ title: "Two Hands, Revised", privacy: "public", status: "published" }).expect(200);
    const after = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);
    expect(after.body).toMatchObject({ title: "Two Hands, Revised", privacy: "private", status: "draft" });
    await request(app).delete(`/api/books/${book._id}`).set(coAuthor.auth).expect(403);

    await request(app).delete(`/api/books/${book._id}/coauthors/${coAuthor.id}`).set(author.auth).expect(204);
    await request(app).get(`/api/books/${book._id}`).set(coAuthor.auth).expect(403);
  });
});

describe("live co-writing", () => {
  it("only lets the book's writers join, and elects one leader who seeds the text", async () => {
    const { author, coAuthor, stranger, book, chapterId } = await setup();
    await request(app).post(`/api/books/${book._id}/coauthors`).set(author.auth).send({ username: coAuthor.username }).expect(201);

    const outsider = await open(stranger.token);
    expect(await join(outsider, book._id, chapterId)).toMatchObject({ ok: false });

    const a = await open(author.token);
    const first = await join(a, book._id, chapterId);
    expect(first).toMatchObject({ ok: true, leader: true, seed: true, peers: [] });

    const b = await open(coAuthor.token);
    const joined = new Promise(resolve => a.once("collab:peer-joined", resolve));
    const second = await join(b, book._id, chapterId);
    expect(second).toMatchObject({ ok: true, leader: false, seed: false });
    expect(second.peers.map(peer => peer.username)).toEqual([author.username]);
    expect((await joined).user.username).toBe(coAuthor.username);
  });

  it("converges concurrent edits from two writers", async () => {
    const { author, coAuthor, book, chapterId } = await setup();
    await request(app).post(`/api/books/${book._id}/coauthors`).set(author.auth).send({ username: coAuthor.username }).expect(201);
    const a = await open(author.token);
    const b = await open(coAuthor.token);
    const ea = editor(a, chapterId);
    const eb = editor(b, chapterId);

    await join(a, book._id, chapterId);
    ea.text.insert(0, "Hello"); // the leader seeds the saved text
    await join(b, book._id, chapterId);
    await wait(150); // b receives the full state from a

    expect(eb.text.toString()).toBe("Hello");
    // Both type at the same moment.
    ea.text.insert(5, " world");
    eb.text.insert(0, ">> ");
    await wait(200);
    expect(ea.text.toString()).toBe(">> Hello world");
    expect(eb.text.toString()).toBe(ea.text.toString());
  });

  it("hands leadership to the remaining writer when the leader leaves", async () => {
    const { author, coAuthor, book, chapterId } = await setup();
    await request(app).post(`/api/books/${book._id}/coauthors`).set(author.auth).send({ username: coAuthor.username }).expect(201);
    const a = await open(author.token);
    const b = await open(coAuthor.token);
    await join(a, book._id, chapterId);
    await join(b, book._id, chapterId);
    const left = new Promise(resolve => b.once("collab:peer-left", resolve));
    a.emit("collab:leave", { chapterId });
    await left;
    // b re-claims on its renewal timer; rejoining claims at once.
    expect(await join(b, book._id, chapterId)).toMatchObject({ ok: true, leader: true });
  });

  it("ignores updates from sockets that haven't joined and oversized updates", async () => {
    const { author, coAuthor, book, chapterId } = await setup();
    await request(app).post(`/api/books/${book._id}/coauthors`).set(author.auth).send({ username: coAuthor.username }).expect(201);
    const a = await open(author.token);
    const b = await open(coAuthor.token);
    await join(a, book._id, chapterId);
    const received = [];
    a.on("collab:update", payload => received.push(payload));
    b.emit("collab:update", { chapterId, update: new Uint8Array([1, 2, 3]) }); // not joined
    await join(b, book._id, chapterId);
    b.emit("collab:update", { chapterId, update: new Uint8Array(600 * 1024) }); // too big
    b.emit("collab:update", { chapterId, update: new Uint8Array([4, 5]) });
    await wait(200);
    expect(received.map(payload => [...new Uint8Array(payload.update)])).toEqual([[4, 5]]);
  });
});
