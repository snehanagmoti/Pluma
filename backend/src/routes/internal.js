// Internal endpoints for the platform, not for browsers.
//
// POST /internal/jobs/:name  runs a recurring job now. An external scheduler
// (the GitHub Actions "scheduled jobs" workflow) calls it, so recurring work
// still happens on hosts whose instances sleep or restart, where in-process
// timers can't be relied on. Authenticated with JOBS_TRIGGER_TOKEN.
const crypto = require("crypto");
const router = require("express").Router();
const jobs = require("../jobs/queue");

const TRIGGERABLE = new Set(["chapters.releaseDue", "recs.trainNeighbors", "clubs.announce"]);

const sameSecret = (given, expected) => {
  const a = crypto.createHash("sha256").update(String(given)).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
};

router.post("/jobs/:name", async (req, res) => {
  const token = process.env.JOBS_TRIGGER_TOKEN;
  if (!token) return res.status(404).json({ message: "Route not found" });
  if (!sameSecret(req.get("Authorization") || "", `Bearer ${token}`)) return res.status(401).json({ message: "Authentication required" });
  if (!TRIGGERABLE.has(req.params.name)) return res.status(404).json({ message: "Unknown job" });
  await jobs.enqueue(req.params.name, {}, { jobId: `${req.params.name.replace(".", "-")}-${Math.floor(Date.now() / 60000)}` });
  res.status(202).json({ queued: req.params.name });
});

module.exports = router;
