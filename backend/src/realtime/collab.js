// Live co-writing: relays Yjs document updates between the editors of one
// chapter, over the existing Socket.IO connection.
//
// The server keeps no document state. Editors in a chapter share a room;
// every edit is a small Yjs update that the server checks (membership, size)
// and forwards. Yjs updates merge in any order, so editors converge without a
// central copy, and the room works the same across API instances because
// rooms fan out through the Redis adapter.
//
// One editor per chapter holds a short lease and is the "leader":
// - when a session starts, the leader seeds the shared document from the
//   saved chapter (nobody else does, so text is never duplicated);
// - the leader alone autosaves the chapter over HTTP, so co-writers never hit
//   save conflicts. Leases expire if the leader vanishes, and the next editor
//   to renew takes over.
// Leases live in Redis when it is available (shared by every instance), and
// in memory otherwise.
const mongoose = require("mongoose");
const logger = require("../utils/logger");
const redisClient = require("../config/redis");

const LEASE_MS = 20_000;
const RENEW_MS = 7_000;
const MAX_UPDATE_BYTES = 512 * 1024;
const MAX_AWARENESS_BYTES = 16 * 1024;
const MAX_SESSIONS_PER_SOCKET = 3;

const roomFor = chapterId => `chapter:${chapterId}`;
const leaseKey = chapterId => `collab:lease:${chapterId}`;
const local = new Map(); // chapterId -> { owner, expiresAt }

const useRedis = () => redisClient.status === "ready";

// True if `owner` holds (or just took, or renewed) the chapter's lease.
const claim = async (chapterId, owner) => {
  if (useRedis()) {
    const key = leaseKey(chapterId);
    const taken = await redisClient.set(key, owner, "PX", LEASE_MS, "NX");
    if (taken) return true;
    const renewed = await redisClient.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end",
      1, key, owner, LEASE_MS
    );
    return renewed === 1;
  }
  const lease = local.get(chapterId);
  const now = Date.now();
  if (!lease || lease.expiresAt <= now || lease.owner === owner) {
    local.set(chapterId, { owner, expiresAt: now + LEASE_MS });
    return true;
  }
  return false;
};

const release = async (chapterId, owner) => {
  if (useRedis()) {
    await redisClient.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1, leaseKey(chapterId), owner
    ).catch(() => undefined);
    return;
  }
  if (local.get(chapterId)?.owner === owner) local.delete(chapterId);
};

const byteLength = value => {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return value.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  return -1;
};

let server = null;

const register = (io, socket) => {
  server = io;
  const sessions = new Map(); // chapterId -> { bookId, timer, leader }
  // A plain copy in socket.data (chapterId -> bookId) so other instances can
  // see it through fetchSockets(); timers stay out of it.
  socket.data.collab = {};
  const userId = socket.data.user.id;

  const inRoom = chapterId => sessions.has(chapterId) && socket.rooms.has(roomFor(chapterId));
  const relay = (event, chapterId, payload) => socket.to(roomFor(chapterId)).emit(event, { chapterId, from: socket.id, ...payload });

  const leave = async chapterId => {
    const session = sessions.get(chapterId);
    if (!session) return;
    clearInterval(session.timer);
    sessions.delete(chapterId);
    delete socket.data.collab[chapterId];
    relay("collab:peer-left", chapterId, {});
    socket.leave(roomFor(chapterId));
    await release(chapterId, socket.id);
  };

  socket.on("collab:join", async (payload, ack) => {
    const reply = typeof ack === "function" ? ack : () => undefined;
    const bookId = String(payload?.bookId || "");
    const chapterId = String(payload?.chapterId || "");
    if (!mongoose.isValidObjectId(bookId) || !mongoose.isValidObjectId(chapterId)) return reply({ ok: false, message: "Invalid chapter" });
    if (sessions.has(chapterId)) await leave(chapterId);
    if (sessions.size >= MAX_SESSIONS_PER_SOCKET) return reply({ ok: false, message: "Too many open chapters" });
    try {
      const Book = require("../models/Book");
      const Chapter = require("../models/Chapter");
      const User = require("../models/User");
      const { canEdit } = require("../services/bookAccess");
      const [book, chapter] = await Promise.all([
        Book.findById(bookId).select("userId coAuthors").lean(),
        Chapter.exists({ _id: chapterId, book: bookId }),
      ]);
      if (!book || !chapter || !canEdit(book, userId)) return reply({ ok: false, message: "You can't edit this chapter" });
      if (!socket.data.username) socket.data.username = (await User.findById(userId).select("username").lean())?.username || "Writer";

      const others = (await io.in(roomFor(chapterId)).fetchSockets()).filter(peer => peer.id !== socket.id);
      socket.join(roomFor(chapterId));
      const leader = await claim(chapterId, socket.id);
      const session = { bookId, leader, timer: null };
      sessions.set(chapterId, session);
      socket.data.collab[chapterId] = bookId;
      // Renew the lease while leading; try to take it over otherwise.
      session.timer = setInterval(async () => {
        try {
          const nowLeader = await claim(chapterId, socket.id);
          if (nowLeader !== session.leader) {
            session.leader = nowLeader;
            socket.emit("collab:role", { chapterId, leader: nowLeader });
          }
        } catch (err) {
          logger.warn({ err: err.message }, "collab lease renewal failed");
        }
      }, RENEW_MS);
      session.timer.unref?.();

      relay("collab:peer-joined", chapterId, { user: { id: userId, username: socket.data.username } });
      return reply({
        ok: true,
        leader,
        seed: leader && others.length === 0,
        peers: others.map(peer => ({ socketId: peer.id, id: peer.data.user?.id, username: peer.data.username })),
      });
    } catch (err) {
      logger.error({ err }, "collab join failed");
      return reply({ ok: false, message: "Couldn't start live editing" });
    }
  });

  socket.on("collab:update", payload => {
    const chapterId = String(payload?.chapterId || "");
    const size = byteLength(payload?.update);
    if (!inRoom(chapterId) || size <= 0 || size > MAX_UPDATE_BYTES) return;
    relay("collab:update", chapterId, { update: payload.update });
  });

  socket.on("collab:awareness", payload => {
    const chapterId = String(payload?.chapterId || "");
    const size = byteLength(payload?.update);
    if (!inRoom(chapterId) || size <= 0 || size > MAX_AWARENESS_BYTES) return;
    relay("collab:awareness", chapterId, { update: payload.update });
  });

  // A full-state reply to one newcomer. The receiver checks the chapter.
  socket.on("collab:sync", payload => {
    const chapterId = String(payload?.chapterId || "");
    const to = String(payload?.to || "");
    const size = byteLength(payload?.update);
    if (!inRoom(chapterId) || !/^[\w-]{10,40}$/.test(to) || size <= 0 || size > MAX_UPDATE_BYTES) return;
    io.to(to).emit("collab:sync", { chapterId, from: socket.id, update: payload.update });
  });

  // The leader saved: tell co-writers the new version so they stay in step.
  socket.on("collab:saved", payload => {
    const chapterId = String(payload?.chapterId || "");
    const version = Number(payload?.version);
    if (!inRoom(chapterId) || !Number.isInteger(version) || version < 1) return;
    relay("collab:saved", chapterId, { version });
  });

  socket.on("collab:leave", payload => { leave(String(payload?.chapterId || "")).catch(() => undefined); });
  socket.on("disconnect", () => { for (const chapterId of [...sessions.keys()]) leave(chapterId).catch(() => undefined); });
};

// Ends a user's live sessions on a book (e.g. when removed as co-author).
const evict = async (bookId, userId) => {
  if (!server) return;
  try {
    const sockets = await server.in(`user:${userId}`).fetchSockets();
    for (const socket of sockets) {
      for (const [chapterId, sessionBookId] of Object.entries(socket.data.collab || {})) {
        if (String(sessionBookId) !== String(bookId)) continue;
        socket.leave(roomFor(chapterId));
        socket.emit("collab:evicted", { chapterId });
      }
    }
  } catch (err) {
    logger.warn({ err: err.message }, "collab eviction failed");
  }
};

module.exports = { register, evict, claim, release, LEASE_MS };
