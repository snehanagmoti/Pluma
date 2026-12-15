// Structured JSON logging. In production every line is machine-parseable so a
// log platform can index it; in development it is pretty-printed when
// pino-pretty is installed.
const pino = require("pino");

const env = process.env.NODE_ENV || "development";
const level = process.env.LOG_LEVEL || (env === "test" ? "silent" : env === "production" ? "info" : "debug");

let transport;
if (env === "development") {
  try {
    require.resolve("pino-pretty");
    transport = { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" } };
  } catch {
    transport = undefined;
  }
}

const logger = pino({
  level,
  transport,
  base: { service: "pluma-api" },
  redact: {
    paths: ["req.headers.authorization", "req.headers.cookie", "*.password", "*.token", "*.apiKey", "*.apiKeys"],
    censor: "[redacted]",
  },
});

module.exports = logger;
