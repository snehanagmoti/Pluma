// Fixed-window rate limiter.
//
// - Shared state lives in Redis when it is available, so limits hold across
//   every API instance. The counter and its expiry are set in one Lua script,
//   so a crash between INCR and EXPIRE can never leave a key without a TTL.
// - Without Redis it falls back to an in-process window (fine for one instance).
// - Clients are identified by authenticated user id when present, otherwise by
//   req.ip. req.ip honours the app's "trust proxy" setting, so a client cannot
//   bypass limits by sending its own X-Forwarded-For header.
const redisClient = require("../config/redis");
const logger = require("../utils/logger");

const LUA_INCR_WITH_TTL = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return { count, ttl }
`;

const memoryWindows = new Map();
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of memoryWindows) if (value.resetAt <= now) memoryWindows.delete(key);
}, 60_000);
sweeper.unref();

const hitMemory = (key, windowMs) => {
  const now = Date.now();
  const current = memoryWindows.get(key);
  if (!current || current.resetAt <= now) {
    const entry = { count: 1, resetAt: now + windowMs };
    memoryWindows.set(key, entry);
    return { count: 1, ttlMs: windowMs };
  }
  current.count += 1;
  return { count: current.count, ttlMs: current.resetAt - now };
};

const hitRedis = async (key, windowMs) => {
  const [count, ttlMs] = await redisClient.eval(LUA_INCR_WITH_TTL, 1, key, windowMs);
  return { count: Number(count), ttlMs: Number(ttlMs) };
};

const defaultKey = req => (req.user?.id ? `u:${req.user.id}` : `ip:${req.ip}`);

/**
 * @param {number} limit             requests allowed per window
 * @param {number} windowSeconds     window length
 * @param {object} [options]
 * @param {string} [options.name]    namespace so separate limiters do not share counters
 * @param {(req) => string} [options.keyBy] custom client identifier
 */
const createRateLimiter = (limit, windowSeconds = 60, { name, keyBy = defaultKey } = {}) => {
  const windowMs = windowSeconds * 1000;
  return async (req, res, next) => {
    const scope = name || req.baseUrl || "global";
    const key = `ratelimit:${scope}:${keyBy(req)}`;
    let result;
    try {
      result = redisClient.status === "ready" ? await hitRedis(key, windowMs) : hitMemory(key, windowMs);
    } catch (err) {
      // Fail open on infrastructure errors, but fall back to the local window
      // rather than disabling protection entirely.
      logger.warn({ err: err.message }, "rate limiter store failed; using in-process window");
      result = hitMemory(key, windowMs);
    }
    const remaining = Math.max(0, limit - result.count);
    const retryAfter = Math.max(1, Math.ceil(result.ttlMs / 1000));
    res.setHeader("RateLimit-Limit", limit);
    res.setHeader("RateLimit-Remaining", remaining);
    res.setHeader("RateLimit-Reset", retryAfter);
    if (result.count > limit) {
      res.setHeader("Retry-After", retryAfter);
      return res.status(429).json({ message: "Too many requests. Please try again later.", retryAfter });
    }
    return next();
  };
};

// Test helper: clears in-process counters.
createRateLimiter.resetMemoryStore = () => memoryWindows.clear();

module.exports = createRateLimiter;
