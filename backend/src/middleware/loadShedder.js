// Load shedding: when this process is saturated, answer some requests
// with a fast 503 instead of letting every request queue until it times out.
//
// Saturation is measured in two ways:
// - event-loop delay (p99 over the last half second), which rises when
//   CPU-bound work such as ranking or JSON encoding piles up;
// - requests in flight, which rises when the database is the bottleneck.
//
// Without this, an overloaded Node process stops answering anything at all:
// the MongoDB driver's heartbeats time out, the connection pool is cleared,
// and the process takes minutes to recover even after load drops. Shedding
// keeps it healthy, and clients retry after Retry-After. Health checks,
// metrics and sign-in are never shed, so the platform keeps routing here
// and people can still log in.
const { monitorEventLoopDelay } = require("perf_hooks");
const client = require("prom-client");
const { registry, gauge } = require("../observability/metrics");

const settings = () => ({
  maxLagMs: Number(process.env.SHED_MAX_LAG_MS) || 200,
  maxInFlight: Number(process.env.SHED_MAX_IN_FLIGHT) || 400,
  enabled: process.env.LOAD_SHEDDING !== "false",
});

const NEVER_SHED = [/^\/health/, /^\/metrics$/, /^\/api\/auth\//, /^\/internal\//];

const histogram = monitorEventLoopDelay({ resolution: 10 });
histogram.enable();
let lagMs = 0;
let inFlight = 0;
const sampler = setInterval(() => {
  lagMs = histogram.percentile(99) / 1e6;
  histogram.reset();
}, 500);
sampler.unref();

const shed = new client.Counter({ name: "pluma_requests_shed_total", help: "Requests answered 503 because the process was saturated", labelNames: ["reason"], registers: [registry] });
gauge("pluma_event_loop_lag_p99_ms", "Event loop delay p99 over the last 500 ms", () => lagMs);
gauge("pluma_requests_in_flight", "Requests currently being handled", () => inFlight);

// True while the process is close to saturation; cheap enough to call per
// request. Expensive features use it to degrade before shedding starts.
const isBusy = () => {
  const { maxLagMs, maxInFlight, enabled } = settings();
  return enabled && (lagMs > maxLagMs * 0.6 || inFlight > maxInFlight * 0.6);
};

const loadShedder = () => (req, res, next) => {
  const { maxLagMs, maxInFlight, enabled } = settings();
  if (enabled && !NEVER_SHED.some(pattern => pattern.test(req.path))) {
    const reason = lagMs > maxLagMs ? "event_loop_lag" : inFlight >= maxInFlight ? "in_flight" : null;
    if (reason) {
      shed.inc({ reason });
      res.setHeader("Retry-After", "2");
      return res.status(503).json({ message: "Pluma is busy right now. Please try again in a moment." });
    }
  }
  inFlight += 1;
  let done = false;
  const finish = () => { if (!done) { done = true; inFlight -= 1; } };
  res.on("finish", finish);
  res.on("close", finish);
  return next();
};

module.exports = { loadShedder, isBusy, _state: () => ({ lagMs, inFlight }) };
