// Runs one API process per CPU core on a single machine (a VM or a large
// container). The primary process only supervises: it forks WEB_CONCURRENCY
// workers that share the listening port, restarts any that die, and passes
// SIGTERM on for a graceful shutdown.
//
// Requirements when WEB_CONCURRENCY > 1:
// - REDIS_URL, so rate limits, caches and realtime events are shared by
//   every worker (Socket.IO's Redis adapter).
// - Browsers should reach Socket.IO over WebSocket (the client tries it
//   first); the long-polling fallback needs sticky sessions, which Node's
//   cluster does not provide.
// Hosted platforms that run several single-process instances (Render,
// Kubernetes) don't need this: use `node src/index.js` and scale instances.
const cluster = require("cluster");
const os = require("os");
const logger = require("./utils/logger");

const workers = Math.max(1, Math.min(Number(process.env.WEB_CONCURRENCY) || os.availableParallelism(), 64));

if (cluster.isPrimary && workers > 1) {
  logger.info({ workers }, "Starting API workers");
  let stopping = false;
  const fork = id => cluster.fork({ PLUMA_WORKER_ID: String(id) }).on("exit", (code, signal) => {
    if (stopping) return;
    logger.warn({ id, code, signal }, "API worker exited; restarting");
    setTimeout(() => fork(id), 1000);
  });
  for (let id = 1; id <= workers; id += 1) fork(id);

  const stop = signal => {
    stopping = true;
    logger.info({ signal }, "Stopping API workers");
    for (const worker of Object.values(cluster.workers)) worker.process.kill("SIGTERM");
    setTimeout(() => process.exit(0), 12_000).unref();
    cluster.on("exit", () => { if (!Object.keys(cluster.workers).length) process.exit(0); });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
} else {
  require("./index").run();
}
