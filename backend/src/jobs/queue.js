// Background jobs.
//
// With Redis (REDIS_URL), jobs go to a durable BullMQ queue: they survive
// restarts, are retried with exponential backoff, and can be processed by the
// API processes themselves (default) or by a separate `npm run worker`
// service when load grows (set JOB_WORKER_INLINE=false on the web service).
//
// Without Redis (local development, or Redis down at enqueue time), jobs run
// in this process right away with the same retry policy. That keeps a
// MongoDB-only setup fully working; it just isn't durable across restarts.
const Redis = require("ioredis");
const logger = require("../utils/logger");
const handlers = require("./handlers");

const QUEUE_NAME = "pluma-jobs";
const DEFAULT_ATTEMPTS = 5;
const DEFAULT_JOB_OPTIONS = {
  attempts: DEFAULT_ATTEMPTS,
  backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

let queue = null;
let worker = null;
const connections = [];
const inlineRuns = new Set();

// Jobs may use their own Redis (JOBS_REDIS_URL): BullMQ needs a Redis that
// never evicts keys, while a cache-only Redis usually evicts (allkeys-lru).
const jobsRedisUrl = () => process.env.JOBS_REDIS_URL || process.env.REDIS_URL;
const durable = () => Boolean(jobsRedisUrl()) && process.env.JOBS_DURABLE !== "false";

const connect = options => {
  const connection = new Redis(jobsRedisUrl(), { maxRetriesPerRequest: null, ...options });
  connection.on("error", err => logger.warn({ err: err.message }, "Job queue Redis error"));
  connections.push(connection);
  return connection;
};

const getQueue = () => {
  if (!queue) {
    const { Queue } = require("bullmq");
    // Fail fast when Redis is down so enqueue can fall back instead of hanging.
    queue = new Queue(QUEUE_NAME, { connection: connect({ enableOfflineQueue: false }), defaultJobOptions: DEFAULT_JOB_OPTIONS });
    queue.on("error", err => logger.warn({ err: err.message }, "Job queue error"));
  }
  return queue;
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const runInline = (name, data, attempts = DEFAULT_ATTEMPTS) => {
  const run = (async () => {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await handlers[name](data);
      } catch (err) {
        if (attempt === attempts) {
          logger.error({ err, job: name }, "Background job failed");
          return undefined;
        }
        await sleep(Math.min(2000 * 2 ** (attempt - 1), 30_000));
      }
    }
    return undefined;
  })();
  inlineRuns.add(run);
  run.finally(() => inlineRuns.delete(run));
  return run;
};

// Queues a job. Resolves once the job is accepted (not when it finishes).
const enqueue = async (name, data, options = {}) => {
  if (typeof handlers[name] !== "function") throw new Error(`Unknown job "${name}"`);
  if (durable()) {
    try {
      const job = await getQueue().add(name, data, options);
      return { id: job.id, durable: true };
    } catch (err) {
      logger.warn({ err: err.message, job: name }, "Queue unavailable; running job in-process");
    }
  }
  runInline(name, data, options.attempts);
  return { id: null, durable: false };
};

const startWorker = ({ concurrency = Number(process.env.JOBS_CONCURRENCY) || 5 } = {}) => {
  if (!durable() || worker) return null;
  const { Worker } = require("bullmq");
  worker = new Worker(QUEUE_NAME, async job => {
    const handler = handlers[job.name];
    if (!handler) throw new Error(`No handler for job "${job.name}"`);
    return handler(job.data);
  }, { connection: connect({}), concurrency });
  worker.on("failed", (job, err) => logger.warn({ err: err.message, job: job?.name, id: job?.id, attempts: job?.attemptsMade }, "Job attempt failed"));
  worker.on("error", err => logger.warn({ err: err.message }, "Job worker error"));
  logger.info({ concurrency }, "Job worker started");
  return worker;
};

// Recurring jobs. With Redis, BullMQ's job scheduler guarantees one run per
// interval across every worker instance. Without it, the single API process
// runs them on a timer (and once soon after start if the model is empty).
const RECURRING = [
  { name: "recs.trainNeighbors", everyMs: (Number(process.env.REC_TRAIN_EVERY_HOURS) || 6) * 3600000 },
  { name: "chapters.releaseDue", everyMs: 60_000 },
  { name: "clubs.announce", everyMs: 5 * 60_000 },
];
const timers = [];
const scheduleRecurring = async () => {
  if (process.env.JOBS_RECURRING === "false") return;
  if (durable()) {
    try {
      for (const job of RECURRING) await getQueue().upsertJobScheduler(job.name, { every: job.everyMs }, { name: job.name, data: {} });
      return;
    } catch (err) {
      logger.warn({ err: err.message }, "Could not register recurring jobs; using in-process timers");
    }
  }
  for (const job of RECURRING) {
    const timer = setInterval(() => runInline(job.name, {}, 1), job.everyMs);
    timer.unref();
    timers.push(timer);
  }
  const ItemNeighbors = require("../models/ItemNeighbors");
  if (!(await ItemNeighbors.estimatedDocumentCount().catch(() => 1))) {
    const first = setTimeout(() => runInline("recs.trainNeighbors", {}, 1), 30_000);
    first.unref();
    timers.push(first);
  }
};

// Job counts by state for metrics (durable mode only).
const counts = async () => {
  if (!durable() || !queue) return { inline_running: inlineRuns.size };
  return queue.getJobCounts("waiting", "active", "delayed", "failed");
};

// Waits for in-process jobs (tests, graceful shutdown).
const drainInline = () => Promise.allSettled([...inlineRuns]);

const close = async () => {
  timers.splice(0).forEach(timer => clearTimeout(timer));
  await drainInline();
  if (worker) await worker.close().catch(() => undefined);
  if (queue) await queue.close().catch(() => undefined);
  await Promise.all(connections.splice(0).map(connection => connection.quit().catch(() => undefined)));
  worker = null;
  queue = null;
};

module.exports = { enqueue, startWorker, scheduleRecurring, drainInline, close, counts, QUEUE_NAME };
