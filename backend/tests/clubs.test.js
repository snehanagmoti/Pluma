const request = require("supertest");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const Notification = require("../src/models/Notification");
const { announceSections } = require("../src/controllers/clubController");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

const DAY = 86_400_000;

const setup = async () => {
  const author = await registerUser(app);
  const host = await registerUser(app);
  const member = await registerUser(app);
  const book = (await request(app).post("/api/books").set(author.auth).send({
    title: "The Lantern Year", privacy: "public", status: "published",
    chapters: [1, 2, 3, 4].map(n => ({ title: `Ch ${n}`, content: `<p>Chapter ${n}</p>` })),
  }).expect(201)).body;
  const club = (await request(app).post("/api/groups").set(host.auth).send({ name: `Lantern club ${Date.now()}`, kind: "book-club", book: book._id }).expect(201)).body;
  await request(app).put(`/api/groups/${club._id}/join`).set(member.auth).expect(200);
  return { author, host, member, book, club };
};

describe("book clubs", () => {
  it("lets only the host set a valid reading plan", async () => {
    const { host, member, club } = await setup();
    const now = Date.now();
    const plan = [
      { fromChapter: 1, toChapter: 2, startsAt: new Date(now - DAY), dueAt: new Date(now + 6 * DAY) },
      { title: "The ending", fromChapter: 3, toChapter: 4, startsAt: new Date(now + 7 * DAY), dueAt: new Date(now + 14 * DAY) },
    ];
    await request(app).put(`/api/groups/${club._id}/club/schedule`).set(member.auth).send({ sections: plan }).expect(403);
    await request(app).put(`/api/groups/${club._id}/club/schedule`).set(host.auth).send({ sections: [{ ...plan[0], toChapter: 9 }] }).expect(400);
    await request(app).put(`/api/groups/${club._id}/club/schedule`).set(host.auth).send({ sections: [plan[0], { ...plan[1], fromChapter: 2 }] }).expect(400);
    const saved = await request(app).put(`/api/groups/${club._id}/club/schedule`).set(host.auth).send({ sections: plan }).expect(200);
    expect(saved.body.schedule.map(section => section.title)).toEqual(["Chapters 1–2", "The ending"]);

    const view = await request(app).get(`/api/groups/${club._id}/club`).set(member.auth).expect(200);
    expect(view.body.sections.map(section => section.state)).toEqual(["current", "upcoming"]);
    expect(view.body.book.title).toBe("The Lantern Year");
    expect(view.body.pace.notStarted).toBe(2);
  });

  it("keeps each section's discussion locked until the member has read that far", async () => {
    const { host, member, book, club } = await setup();
    const now = Date.now();
    await request(app).put(`/api/groups/${club._id}/club/schedule`).set(host.auth).send({ sections: [
      { fromChapter: 1, toChapter: 2, startsAt: new Date(now - DAY), dueAt: new Date(now + DAY) },
      { fromChapter: 3, toChapter: 4, startsAt: new Date(now + DAY), dueAt: new Date(now + 2 * DAY) },
    ] }).expect(200);

    const locked = await request(app).post(`/api/groups/${club._id}/club/sections/0/posts`).set(member.auth).send({ body: "Too early" }).expect(403);
    expect(locked.body.locked).toBe(true);

    // Reading into chapter 3 means chapters 1–2 are done.
    await request(app).put(`/api/reading/${book._id}`).set(member.auth).send({ chapterIndex: 2, scrollPercent: 10 }).expect(200);
    await request(app).post(`/api/groups/${club._id}/club/sections/0/posts`).set(member.auth).send({ body: "That twist!" }).expect(201);
    await request(app).get(`/api/groups/${club._id}/club/sections/1/posts`).set(member.auth).expect(403);
    await request(app).get(`/api/groups/${club._id}/club/sections/0/posts`).set(host.auth).expect(403);

    const posts = await request(app).get(`/api/groups/${club._id}/club/sections/0/posts`).set(member.auth).expect(200);
    expect(posts.body.posts).toMatchObject([{ body: "That twist!", user: { username: member.username } }]);
    const view = await request(app).get(`/api/groups/${club._id}/club`).set(member.auth).expect(200);
    expect(view.body.sections.map(section => [section.unlocked, section.posts])).toEqual([[true, 1], [false, 0]]);
    expect(view.body.pace.byChapter).toEqual([{ chapter: 3, members: 1 }]);

    const outsider = await registerUser(app);
    await request(app).get(`/api/groups/${club._id}/club`).set(outsider.auth).expect(403);
  });

  it("announces each section once when it starts", async () => {
    const { host, member, club } = await setup();
    const now = Date.now();
    await request(app).put(`/api/groups/${club._id}/club/schedule`).set(host.auth).send({ sections: [
      { fromChapter: 1, toChapter: 2, startsAt: new Date(now + 1000), dueAt: new Date(now + DAY) },
    ] }).expect(200);
    expect(await announceSections()).toEqual({ announced: 0 });
    await new Promise(resolve => setTimeout(resolve, 1100));
    expect(await announceSections()).toEqual({ announced: 1 });
    expect(await announceSections()).toEqual({ announced: 0 });
    // Fan-out runs in-process here; give it a moment.
    for (let i = 0; i < 20 && !(await Notification.exists({ recipient: member.id, type: "club_section" })); i += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(await Notification.countDocuments({ type: "club_section" })).toBe(2);
  });
});
