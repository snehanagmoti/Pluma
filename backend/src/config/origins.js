// Browser origins allowed to call the API with cookies (and open sockets).
// The API's own origin is always allowed in addition to these.
const resolveAllowedOrigins = config =>
  [config.CLIENT_URLS || config.CLIENT_URL || "http://localhost:3000", process.env.PUBLIC_URL, process.env.RENDER_EXTERNAL_URL]
    .filter(Boolean)
    .join(",")
    .split(",")
    .map(value => value.trim().replace(/\/$/, ""))
    .filter(Boolean);

// `selfOrigin` is "<protocol>://<host>" of the incoming request.
const isAllowedOrigin = (allowedOrigins, origin, selfOrigin) => {
  const normalized = String(origin || "").replace(/\/$/, "");
  return allowedOrigins.includes(normalized) || (Boolean(selfOrigin) && normalized === selfOrigin);
};

module.exports = { resolveAllowedOrigins, isAllowedOrigin };
