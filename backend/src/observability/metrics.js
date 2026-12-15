// Prometheus metrics at GET /metrics.
//
// - Request latency histogram per method, route pattern and status, so p50 /
//   p95 / p99 per endpoint can be graphed and alerted on (Grafana Cloud,
//   Prometheus, or any OpenMetrics scraper).
// - Node process metrics (event loop lag, heap, GC, CPU).
// - Pluma gauges read at scrape time: open sockets, queued/failed jobs.
//
// In production the endpoint requires `Authorization: Bearer $METRICS_TOKEN`
// and is disabled when METRICS_TOKEN is unset. Requests slower than
// SLOW_REQUEST_MS (default 1000) are also logged with their route.
const client = require("prom-client");
const logger = require("../utils/logger");

const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: "pluma_" });

const httpDuration = new client.Histogram({
  name: "pluma_http_request_duration_seconds",
  help: "HTTP request latency by route",
  labelNames: ["method", "route", "status"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

const collectors = [];
// Registers a gauge whose value is computed when /metrics is scraped.
const gauge = (name, help, read, labelNames = []) => {
  const metric = new client.Gauge({
    name,
    help,
    labelNames,
    registers: [registry],
    async collect() {
      try {
        const value = await read();
        if (value && typeof value === "object") {
          this.reset();
          for (const [label, count] of Object.entries(value)) this.set({ [labelNames[0]]: label }, Number(count) || 0);
        } else {
          this.set(Number(value) || 0);
        }
      } catch {
        // A failing collector must never break the scrape.
      }
    },
  });
  collectors.push(metric);
  return metric;
};

const routeOf = req => {
  if (req.route?.path) return `${req.baseUrl || ""}${req.route.path}`;
  return req.originalUrl?.startsWith("/api/") ? "unmatched" : "static";
};

const SLOW_MS = Number(process.env.SLOW_REQUEST_MS || 1000);

const httpMetrics = () => (req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const seconds = Number(process.hrtime.bigint() - started) / 1e9;
    const route = routeOf(req);
    httpDuration.observe({ method: req.method, route, status: String(res.statusCode) }, seconds);
    if (seconds * 1000 >= SLOW_MS) logger.warn({ route, method: req.method, status: res.statusCode, ms: Math.round(seconds * 1000), reqId: req.id }, "Slow request");
  });
  next();
};

const metricsHandler = config => async (req, res) => {
  const token = process.env.METRICS_TOKEN;
  if (config.NODE_ENV === "production" && !token) return res.status(404).json({ message: "Route not found" });
  if (token && req.get("Authorization") !== `Bearer ${token}`) return res.status(401).json({ message: "Authentication required" });
  res.set("Content-Type", registry.contentType);
  res.set("Cache-Control", "no-store");
  return res.send(await registry.metrics());
};

module.exports = { registry, httpMetrics, metricsHandler, gauge };
