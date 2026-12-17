const request = require("supertest");
const { app } = require("../src/index");
const jobs = require("../src/jobs/queue");
const { connectTestDb, disconnectTestDb } = require("./helpers");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
afterEach(() => { delete process.env.JOBS_TRIGGER_TOKEN; jest.restoreAllMocks(); });

describe("scheduled job trigger", () => {
  it("is hidden without a token, rejects wrong tokens and unknown jobs, and queues known jobs", async () => {
    await request(app).post("/internal/jobs/chapters.releaseDue").expect(404);
    process.env.JOBS_TRIGGER_TOKEN = "x".repeat(40);
    const enqueue = jest.spyOn(jobs, "enqueue").mockResolvedValue({ id: null });
    await request(app).post("/internal/jobs/chapters.releaseDue").set("Authorization", "Bearer wrong").expect(401);
    await request(app).post("/internal/jobs/users.deleteAll").set("Authorization", `Bearer ${"x".repeat(40)}`).expect(404);
    await request(app).post("/internal/jobs/chapters.releaseDue").set("Authorization", `Bearer ${"x".repeat(40)}`).expect(202);
    expect(enqueue).toHaveBeenCalledWith("chapters.releaseDue", {}, expect.objectContaining({ jobId: expect.stringMatching(/^chapters-releaseDue-\d+$/) }));
  });
});
