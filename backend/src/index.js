require("dotenv").config({ quiet: true });
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const mongoose = require("mongoose");
const pinoHttp = require("pino-http");

const { loadEnv } = require("./config/env");
const logger = require("./utils/logger");
const connectDB = require("./config/db");
const redisClient = require("./config/redis");
const createRateLimiter = require("./middleware/rateLimiter");
const { optionalAuth } = require("./middleware/auth");
const { createCsrfGuard } = require("./middleware/csrf");
const { resolveAllowedOrigins, isAllowedOrigin } = require("./config/origins");
const realtime = require("./realtime");
const jobs = require("./jobs/queue");
const activity = require("./services/activityBuffer");
const { httpMetrics, metricsHandler } = require("./observability/metrics");
const { loadShedder } = require("./middleware/loadShedder");
require("./observability/gauges");

const bookRoute = require("./routes/books");
const userRoute = require("./routes/users");
const authRoute = require("./routes/auth");
const aiRoute = require("./routes/ai");
const groupRoute = require("./routes/groups");
const socialRoute = require("./routes/social");
const messageRoute = require("./routes/messages");
const notificationRoute = require("./routes/notifications");
const catalogRoute = require("./routes/catalog");
const libraryRoute = require("./routes/library");
const readingRoute = require("./routes/reading");
const recommendationRoute = require("./routes/recommendations");

const REQUEST_ID = /^[\w-]{8,64}$/;

// Content Security Policy for the web client when the API serves it.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https://accounts.google.com/gsi/",
  "frame-src https://accounts.google.com/gsi/",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Serves the built web client from the same origin as the API, so session
// cookies are first-party and no cross-site cookie settings are needed.
const mountClient = (app, distDir) => {
  const indexFile = path.join(distDir, "index.html");
  if (!distDir || !fs.existsSync(indexFile)) return false;
  // Fingerprinted build assets never change: cache for a year.
  app.use("/assets", express.static(path.join(distDir, "assets"), { immutable: true, maxAge: "365d", index: false, fallthrough: false }));
  app.use(express.static(distDir, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/|api$|health\/).*/, (req, res) => {
    res.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(indexFile);
  });
  return true;
};

const createApp = (config = loadEnv()) => {
  const app = express();
  app.disable("x-powered-by");
  // Only trust X-Forwarded-For when the deployment says how many proxies sit
  // in front of us; otherwise clients could spoof their IP.
  app.set("trust proxy", config.TRUST_PROXY);

  app.use(httpMetrics());
  app.use(loadShedder());
  app.use(pinoHttp({
    logger,
    genReqId(req, res) {
      const incoming = req.headers["x-request-id"];
      const id = typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    customLogLevel: (req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
    autoLogging: { ignore: req => req.url.startsWith("/health") || req.url === "/metrics" },
    serializers: { req: req => ({ id: req.id, method: req.method, url: req.url }), res: res => ({ statusCode: res.statusCode }) },
  }));

  // Same-origin requests (the API serving the client) are always allowed;
  // other origins must be listed in CLIENT_URLS.
  const allowedOrigins = resolveAllowedOrigins(config);
  app.use("/api", cors((req, callback) => {
    const origin = req.get("Origin");
    if (!origin || isAllowedOrigin(allowedOrigins, origin, `${req.protocol}://${req.get("host")}`)) return callback(null, { origin: Boolean(origin), credentials: true });
    const error = new Error("Origin is not allowed");
    error.status = 403;
    return callback(error);
  }));
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), geolocation=(), payment=()");
    if (config.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });

  // Signed-in users get a per-account budget; anonymous traffic is per IP.
  const globalLimit = Number(process.env.API_RATE_LIMIT_PER_MIN) || 300;
  app.use("/api", createCsrfGuard(allowedOrigins), optionalAuth, createRateLimiter(globalLimit, 60, { name: "api" }));

  app.use("/api/auth", authRoute);
  app.use("/api/users", userRoute);
  app.use("/api/books", bookRoute);
  app.use("/api/ai", aiRoute);
  app.use("/api/groups", groupRoute);
  app.use("/api/social", socialRoute);
  app.use("/api/messages", messageRoute);
  app.use("/api/notifications", notificationRoute);
  app.use("/api/catalog", catalogRoute);
  app.use("/api/library", libraryRoute);
  app.use("/api/reading", readingRoute);
  app.use("/api/recommendations", recommendationRoute);
  app.use("/api/beta", require("./routes/beta"));

  app.get("/metrics", metricsHandler(config));
  app.use("/internal", express.json({ limit: "10kb" }), require("./routes/internal"));
  app.get("/health/live", (req, res) => res.status(200).json({ status: "ok" }));
  app.get("/health/ready", (req, res) => {
    const databaseReady = mongoose.connection.readyState === 1;
    res.status(databaseReady ? 200 : 503).json({ status: databaseReady ? "ready" : "not-ready", database: databaseReady ? "connected" : "disconnected", cache: redisClient.status });
  });

  if (config.NODE_ENV !== "test") {
    const distDir = process.env.CLIENT_DIST_DIR || path.resolve(__dirname, "../../client/dist");
    if (process.env.SERVE_CLIENT !== "false" && mountClient(app, distDir)) logger.info({ distDir }, "Serving web client");
  }
  // Only reached when no web client is mounted, which owns "/" otherwise.
  app.get("/", (req, res) => res.json({ status: "ok", message: "Pluma API is running" }));

  app.use((req, res) => res.status(404).json({ message: "Route not found" }));

  app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") return res.status(400).json({ message: "Malformed JSON body" });
    if (err.type === "entity.too.large") return res.status(413).json({ message: "Request body is too large" });
    if (err.status === 403) return res.status(403).json({ message: err.message });
    if (err.name === "CastError") return res.status(400).json({ message: "Invalid identifier" });
    req.log.error({ err }, "Unhandled server error");
    return res.status(500).json({ message: "Internal server error", requestId: req.id });
  });

  return app;
};

const app = createApp();

let server;
const start = async () => {
  const config = loadEnv();
  await connectDB(config.MONGO_URI);
  server = app.listen(config.PORT, () => logger.info({ port: config.PORT }, "Pluma API listening"));
  await realtime.attach(server, { allowedOrigins: resolveAllowedOrigins(config) });
  activity.start();
  // Process background jobs here unless a separate `npm run worker` does.
  if (process.env.JOB_WORKER_INLINE !== "false") {
    jobs.startWorker();
    // In cluster mode only the first worker runs in-process recurring timers.
    if (!process.env.PLUMA_WORKER_ID || process.env.PLUMA_WORKER_ID === "1") {
      jobs.scheduleRecurring().catch(err => logger.warn({ err: err.message }, "Recurring jobs not scheduled"));
    }
  }
  // Keep-alive longer than typical load balancer idle timeouts (60s) to avoid 502s.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  return server;
};

const shutdown = async () => {
  await realtime.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await activity.stop();
  await jobs.close();
  if (redisClient.status === "ready") await redisClient.quit().catch(() => undefined);
  await mongoose.connection.close().catch(() => undefined);
};

// Starts the server with signal handling (used directly and by cluster.js).
const run = () => {
  start().catch(err => {
    logger.fatal({ err }, "Failed to start");
    process.exit(1);
  });
  const stop = signal => {
    logger.info({ signal }, "Shutting down");
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    shutdown().finally(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("unhandledRejection", reason => logger.error({ err: reason }, "Unhandled promise rejection"));
};

if (require.main === module) run();

module.exports = { app, createApp, start, shutdown, run };
