const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const ChapterRecap = require("../src/models/ChapterRecap");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

jest.mock("../src/utils/langchainService", () => ({
  invoke: jest.fn(async prompt => (prompt.includes("Previously on") ? "Mira reaches the harbour and hides the map." : "A short summary.")),
  PROVIDER_CONFIG: {},
}));
const { invoke } = require("../src/utils/langchainService");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  invoke.mockClear();
  await clearCollections();
});

const longText = words => `<p>${"The tide came in over the old stone wall. ".repeat(words)}</p>`;

describe("chapter recaps", () => {
  it("builds one shared recap from earlier chapters only, and rebuilds it when they change", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const book = (await request(app).post("/api/books").set(author.auth).send({
      title: "Harbour", privacy: "public", status: "published",
      chapters: [
        { title: "Arrival", content: "<p>Mira arrives at the harbour. She carries a map.</p>" },
        { title: "Storm", content: "<p>A storm traps her in the lighthouse.</p>" },
        { title: "Secret", content: "<p>The keeper is her father.</p>" },
      ],
    }).expect(201)).body;
    const { body: { chapters } } = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);

    const first = await request(app).get(`/api/books/${book._id}/chapters/${chapters[0]._id}/recap`).set(reader.auth).expect(200);
    expect(first.body.recap).toBeNull();

    const third = await request(app).get(`/api/books/${book._id}/chapters/${chapters[2]._id}/recap`).set(reader.auth).expect(200);
    expect(third.body.recap.method).toBe("summaries");
    expect(third.body.recap.text).toContain("Arrival: Mira arrives at the harbour.");
    expect(third.body.recap.text).toContain("Storm:");
    expect(third.body.recap.text).not.toContain("father"); // never spoils the chapter itself
    expect(invoke).not.toHaveBeenCalled(); // AI is off unless the author opts in

    // Shared: a second reader reuses the stored recap.
    const other = await registerUser(app);
    await request(app).get(`/api/books/${book._id}/chapters/${chapters[2]._id}/recap`).set(other.auth).expect(200);
    expect(await ChapterRecap.countDocuments()).toBe(1);

    // Editing an earlier chapter invalidates it.
    const current = await request(app).get(`/api/books/${book._id}/chapters/${chapters[1]._id}`).set(author.auth).expect(200);
    await request(app).patch(`/api/books/${book._id}/chapters/${chapters[1]._id}`).set(author.auth)
      .send({ content: "<p>A storm floods the lighthouse.</p>", version: current.body.version }).expect(200);
    const updated = await request(app).get(`/api/books/${book._id}/chapters/${chapters[2]._id}/recap`).set(reader.auth).expect(200);
    expect(updated.body.recap.text).toContain("floods the lighthouse");
  });

  it("uses AI when the author opts in, filling missing chapter summaries once", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const book = (await request(app).post("/api/books").set(author.auth).send({
      title: "Harbour", privacy: "public", status: "published",
      chapters: [{ title: "Arrival", content: longText(10) }, { title: "Storm", content: longText(10) }],
    }).expect(201)).body;
    await request(app).put(`/api/books/${book._id}`).set(author.auth).send({ aiRecaps: true }).expect(200);
    const { body: { chapters } } = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);

    const [a, b] = await Promise.all([reader, author].map(user => request(app).get(`/api/books/${book._id}/chapters/${chapters[1]._id}/recap`).set(user.auth)));
    expect(a.body.recap).toMatchObject({ method: "ai", text: "Mira reaches the harbour and hides the map." });
    expect(b.body.recap.text).toBe(a.body.recap.text);
    expect(invoke).toHaveBeenCalledTimes(2); // one chapter summary + one recap, despite two readers at once

    await request(app).get(`/api/books/${book._id}/chapters/${chapters[1]._id}/recap`).set(reader.auth).expect(200);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("falls back to summaries when the AI provider fails", async () => {
    invoke.mockRejectedValue(new Error("quota exceeded"));
    const author = await registerUser(app);
    const book = (await request(app).post("/api/books").set(author.auth).send({
      title: "Harbour", privacy: "public", status: "published", aiRecaps: true,
      chapters: [{ title: "Arrival", content: "<p>Mira arrives.</p>" }, { title: "Storm", content: "<p>Rain.</p>" }],
    }).expect(201)).body;
    await request(app).put(`/api/books/${book._id}`).set(author.auth).send({ aiRecaps: true }).expect(200);
    const { body: { chapters } } = await request(app).get(`/api/books/${book._id}`).set(author.auth).expect(200);
    const res = await request(app).get(`/api/books/${book._id}/chapters/${chapters[1]._id}/recap`).set(author.auth).expect(200);
    expect(res.body.recap).toMatchObject({ method: "summaries", text: "Arrival: Mira arrives." });
    invoke.mockReset();
  });
});
