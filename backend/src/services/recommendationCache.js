// Per-user cache of computed recommendation lists.
//
// Recommendations are expensive (several queries plus ranking) but change only
// when the reader's library or feedback changes, so results are cached for a
// few minutes and invalidated explicitly on those writes. Redis is used when
// available so every API instance shares the cache; otherwise a bounded
// in-process LRU keeps memory flat under many users.
const redisClient = require("../config/redis");
const logger = require("../utils/logger");

const TTL_SECONDS = Number(process.env.REC_CACHE_TTL_SECONDS) || 300;
const MAX_LOCAL_USERS = Number(process.env.REC_CACHE_MAX_USERS) || 20_000;
const local = new Map(); // userId -> { expiresAt, entries: Map(field -> value) }

const keyFor = userId => `recs:${userId}`;
const useRedis = () => redisClient.status === "ready";

const get = async (userId, field) => {
  try {
    if (useRedis()) {
      const raw = await redisClient.hget(keyFor(userId), field);
      return raw ? JSON.parse(raw) : null;
    }
  } catch (err) {
    logger.warn({ err: err.message }, "recommendation cache read failed");
    return null;
  }
  const entry = local.get(String(userId));
  if (!entry || entry.expiresAt <= Date.now()) return null;
  local.delete(String(userId)); // refresh LRU position
  local.set(String(userId), entry);
  return entry.entries.get(field) || null;
};

const set = async (userId, field, value) => {
  try {
    if (useRedis()) {
      await redisClient.multi().hset(keyFor(userId), field, JSON.stringify(value)).expire(keyFor(userId), TTL_SECONDS).exec();
      return;
    }
  } catch (err) {
    logger.warn({ err: err.message }, "recommendation cache write failed");
    return;
  }
  const id = String(userId);
  let entry = local.get(id);
  if (!entry || entry.expiresAt <= Date.now()) entry = { expiresAt: Date.now() + TTL_SECONDS * 1000, entries: new Map() };
  entry.entries.set(field, value);
  local.delete(id);
  local.set(id, entry);
  while (local.size > MAX_LOCAL_USERS) local.delete(local.keys().next().value);
};

const invalidate = async userId => {
  local.delete(String(userId));
  if (useRedis()) await redisClient.del(keyFor(userId)).catch(err => logger.warn({ err: err.message }, "recommendation cache invalidation failed"));
};

const clear = () => local.clear();

module.exports = { get, set, invalidate, clear };
