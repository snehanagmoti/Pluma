const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const Notification = require("../src/models/Notification");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

const privateDraft = async author => {
  const res = await request(app).post("/api/books").set(author.auth).send({
    title: "Salt Road",
    privacy: "private",
    status: "draft",
    chapters: [{ title: "One", content: "<p>Start</p>" }, { title: "Two", content: "<p>Middle</p>" }],
  }).expect(201);
  return res.body;
};

describe("beta readers", () => {
  it("lets an invited reader read a private draft only after accepting", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const stranger = await registerUser(app);
    const book = await privateDraft(author);

    await request(app).get(`/api/books/${book._id}`).set(reader.auth).expect(403);
    await request(app).post(`/api/books/${book._id}/beta/readers`).set(reader.auth).send({ username: stranger.username }).expect(403);
    await request(app).post(`/api/books/${book._id}/beta/readers`).set(author.auth).send({ username: reader.username, note: "Be honest!" }).expect(201);
    await request(app).post(`/api/books/${book._id}/beta/readers`).set(author.auth).send({ username: reader.username }).expect(409);
    await request(app).post(`/api/books/${book._id}/beta/readers`).set(author.auth).send({ username: "nobody-here" }).expect(404);
    expect(await Notification.countDocuments({ recipient: reader.id, type: "beta_invite" })).toBe(1);

    // Invited but not yet accepted: still no access.
    await request(app).get(`/api/books/${book._id}`).set(reader.auth).expect(403);
    const invites = await request(app).get("/api/beta/invites").set(reader.auth).expect(200);
    expect(invites.body.invites).toMatchObject([{ status: "invited", note: "Be honest!", book: { title: "Salt Road" } }]);

    await request(app).post(`/api/beta/invites/${book._id}/accept`).set(reader.auth).expect(200);
    const opened = await request(app).get(`/api/books/${book._id}`).set(reader.auth).expect(200);
    expect(opened.body.viewerRole).toBe("beta");
    expect(opened.body.chapters).toHaveLength(2);
    const chapter = await request(app).get(`/api/books/${book._id}/chapters/${opened.body.chapters[1]._id}`).set(reader.auth).expect(200);
    expect(chapter.body.content).toContain("Middle");
    await request(app).put(`/api/reading/${book._id}`).set(reader.auth).send({ chapterIndex: 1, scrollPercent: 40 }).expect(200);

    // Others still can't, and the reader can't edit.
    await request(app).get(`/api/books/${book._id}`).set(stranger.auth).expect(403);
    await request(app).patch(`/api/books/${book._id}/chapters/${opened.body.chapters[0]._id}`).set(reader.auth).send({ content: "<p>x</p>" }).expect(403);

    const list = await request(app).get(`/api/books/${book._id}/beta/readers`).set(author.auth).expect(200);
    expect(list.body.readers).toMatchObject([{ status: "accepted", user: { username: reader.username }, progress: { chapterIndex: 1 } }]);

    // Removing the reader revokes access.
    await request(app).delete(`/api/books/${book._id}/beta/readers/${reader.id}`).set(author.auth).expect(204);
    await request(app).get(`/api/books/${book._id}`).set(reader.auth).expect(403);
  });

  it("collects chapter feedback, shows it to the author and summarises reactions", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const other = await registerUser(app);
    const book = await privateDraft(author);
    for (const user of [reader, other]) {
      await request(app).post(`/api/books/${book._id}/beta/readers`).set(author.auth).send({ username: user.username }).expect(201);
      await request(app).post(`/api/beta/invites/${book._id}/accept`).set(user.auth).expect(200);
    }
    const { body: { chapters } } = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);
    const [one, two] = chapters;

    await request(app).post(`/api/books/${book._id}/beta/comments`).set(reader.auth).send({ chapterId: one._id }).expect(400);
    const first = await request(app).post(`/api/books/${book._id}/beta/comments`).set(reader.auth)
      .send({ chapterId: one._id, quote: "Start", body: "Who is speaking here?", reaction: "confused" }).expect(201);
    await request(app).post(`/api/books/${book._id}/beta/comments`).set(reader.auth).send({ chapterId: two._id, reaction: "hooked" }).expect(201);
    await request(app).post(`/api/books/${book._id}/beta/comments`).set(other.auth).send({ chapterId: two._id, body: "Loved it", reaction: "hooked" }).expect(201);
    await request(app).post(`/api/books/${book._id}/beta/comments`).set(author.auth).send({ chapterId: one._id, body: "self" }).expect(403);

    // One notification per reader per hour, not one per comment.
    expect(await Notification.countDocuments({ recipient: author.id, type: "beta_feedback" })).toBe(2);

    const mine = await request(app).get(`/api/books/${book._id}/beta/comments`).set(reader.auth).expect(200);
    expect(mine.body.comments).toHaveLength(2);
    const all = await request(app).get(`/api/books/${book._id}/beta/comments`).set(author.auth).expect(200);
    expect(all.body.comments).toHaveLength(3);
    expect(all.body.comments[0]).toMatchObject({ user: { username: other.username }, chapter: { title: "Two" } });

    await request(app).patch(`/api/books/${book._id}/beta/comments/${first.body._id}`).set(reader.auth).send({ resolved: true }).expect(403);
    await request(app).patch(`/api/books/${book._id}/beta/comments/${first.body._id}`).set(author.auth).send({ resolved: true }).expect(200);
    const open = await request(app).get(`/api/books/${book._id}/beta/comments?status=open`).set(author.auth).expect(200);
    expect(open.body.comments.map(comment => comment.body)).toEqual(["Loved it", ""]);

    const summary = await request(app).get(`/api/books/${book._id}/beta/summary`).set(author.auth).expect(200);
    expect(summary.body.chapters).toMatchObject([
      { title: "One", comments: 1, open: 0, reactions: { confused: 1, hooked: 0 } },
      { title: "Two", comments: 1, open: 1, reactions: { hooked: 2 } },
    ]);
  });
});
