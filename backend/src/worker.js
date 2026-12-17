// Standalone job worker: `npm run worker`. Use it when background work should
// not share CPU with web requests (set JOB_WORKER_INLINE=false on the web
// service). Realtime events from here reach browsers through the Redis
// emitter, so the worker needs the same REDIS_URL as the API.
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const { loadEnv } = require("./config/env");
const connectDB = require("./config/db");
const logger = require("./utils/logger");
const jobs = require("./jobs/queue");

const run = async () => {
  const config = loadEnv();
  if (!process.env.REDIS_URL && !process.env.JOBS_REDIS_URL) throw new Error("The standalone worker needs REDIS_URL or JOBS_REDIS_URL (jobs run in-process without Redis)");
  await connectDB(config.MONGO_URI);
  jobs.startWorker();
  await jobs.scheduleRecurring();
  const stop = async signal => {
    logger.info({ signal }, "Worker shutting down");
    const force = setTimeout(() => process.exit(1), 30_000);
    force.unref();
    await jobs.close();
    await mongoose.connection.close().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
};

run().catch(err => {
  logger.fatal({ err }, "Worker failed to start");
  process.exit(1);
});
