// Pluma-specific gauges, read when /metrics is scraped.
const mongoose = require("mongoose");
const { gauge } = require("./metrics");
const realtime = require("../realtime");
const jobs = require("../jobs/queue");
const activity = require("../services/activityBuffer");

gauge("pluma_realtime_connections", "Open Socket.IO connections on this instance", () => realtime.getServer()?.engine?.clientsCount || 0);
gauge("pluma_jobs", "Background jobs by state", () => jobs.counts(), ["state"]);
gauge("pluma_activity_pending", "Buffered view counters and interactions awaiting flush", () => activity.pending(), ["kind"]);
gauge("pluma_mongo_connected", "1 when the MongoDB connection is open", () => (mongoose.connection.readyState === 1 ? 1 : 0));
