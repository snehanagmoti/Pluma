// Realtime delivery (Socket.IO) for messages, typing indicators and
// notifications, replacing the client's 8-30 second polling loops.
//
// - Served on /api/socket.io, so the httpOnly access cookie (path /api) is
//   sent with the handshake. Scripts may pass { auth: { token } } instead.
// - The handshake Origin must be the API's own origin or an allowed client
//   origin; this blocks cross-site WebSocket hijacking with a victim's cookie.
// - Each socket joins a room per user ("user:<id>"); the HTTP handlers call
//   emitToUser() after writing to MongoDB, so the database stays the source of
//   truth and a missed event is recovered by refetching on reconnect.
// - With Redis available, the Redis adapter fans events out across every API
//   instance; without it, delivery is limited to this process (fine for one
//   instance, and the client falls back to slow polling when disconnected).
// - Sockets are disconnected when their access token expires; the client
//   refreshes the session and reconnects.
const { verifyAccessToken } = require("../services/sessionService");
const { Server } = require("socket.io");
const logger = require("../utils/logger");
const redisClient = require("../config/redis");
const { ACCESS_COOKIE } = require("../services/sessionService");
const { isAllowedOrigin } = require("../config/origins");
const Conversation = require("../models/Conversation");
// Loaded with this module, not on first connection: a late require would
// build a second Redis client (its own module copy) that nobody closes.
const collab = require("./collab");

const TYPING_INTERVAL_MS = 2000;
let io = null;
let adapterClients = [];

const userRoom = userId => `user:${userId}`;

// Reads one cookie from a Cookie header (the access token is base64url and
// never needs decoding, but encoded values are handled for safety).
const readCookie = (header, name) => {
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return "";
      }
    }
  }
  return "";
};

const readHandshakeToken = handshake => {
  if (typeof handshake.auth?.token === "string" && handshake.auth.token) return handshake.auth.token;
  return readCookie(handshake.headers?.cookie, ACCESS_COOKIE);
};

const hostOf = value => {
  try {
    return new URL(value).host;
  } catch {
    return null;
  }
};

const createServer = (httpServer, { allowedOrigins = [] } = {}) => {
  const server = new Server(httpServer, {
    path: "/api/socket.io",
    serveClient: false,
    // Origin is enforced in allowRequest below (which can see the Host
    // header); cors only needs to reflect it for the polling transport.
    cors: { origin: true, credentials: true },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!origin) return callback(null, true); // non-browser clients; they must still present a token
      const sameHost = hostOf(origin) === req.headers.host;
      callback(null, sameHost || isAllowedOrigin(allowedOrigins, origin, null));
    },
    pingInterval: 25_000,
    pingTimeout: 20_000,
    // Live co-writing sends Yjs updates (a whole chapter when someone joins);
    // collab.js caps each message type well below this.
    maxHttpBufferSize: 1024 * 1024,
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60_000 },
  });

  server.use((socket, next) => {
    const token = readHandshakeToken(socket.handshake);
    if (!token || !process.env.JWT_SECRET) return next(new Error("unauthorized"));
    try {
      socket.data.user = verifyAccessToken(token);
      return next();
    } catch {
      return next(new Error("unauthorized"));
    }
  });

  server.on("connection", socket => {
    const { id: userId, exp } = socket.data.user;
    socket.join(userRoom(userId));
    socket.data.peers = new Map(); // conversation id -> other participant ids (membership verified)
    socket.data.lastTypingAt = 0;

    if (exp) {
      const msLeft = exp * 1000 - Date.now();
      const timer = setTimeout(() => socket.disconnect(true), Math.max(0, msLeft));
      timer.unref?.();
      socket.on("disconnect", () => clearTimeout(timer));
    }

    collab.register(server, socket);

    socket.on("typing", async payload => {
      const conversationId = String(payload?.conversationId || "");
      const now = Date.now();
      if (!/^[a-f\d]{24}$/i.test(conversationId) || now - socket.data.lastTypingAt < TYPING_INTERVAL_MS) return;
      socket.data.lastTypingAt = now;
      try {
        // Membership is checked once per conversation per socket.
        if (!socket.data.peers.has(conversationId)) {
          const conversation = await Conversation.findOne({ _id: conversationId, participants: userId }).select("participants").lean();
          if (!conversation) return;
          if (socket.data.peers.size >= 200) socket.data.peers.clear();
          socket.data.peers.set(conversationId, conversation.participants.map(String).filter(id => id !== userId));
        }
        for (const peer of socket.data.peers.get(conversationId)) {
          server.to(userRoom(peer)).emit("typing", { conversationId, userId });
        }
      } catch (err) {
        logger.warn({ err: err.message }, "typing relay failed");
      }
    });
  });

  return server;
};

// Connects the Redis adapter so events reach sockets on every instance.
// Returns the two Redis connections it opened, or [] when Redis is off.
const connectRedisAdapter = async server => {
  if (!process.env.REDIS_URL || redisClient.status === "disabled" || typeof redisClient.duplicate !== "function") return [];
  const clients = [];
  try {
    const { createAdapter } = require("@socket.io/redis-adapter");
    const pub = redisClient.duplicate({ lazyConnect: true, enableOfflineQueue: true, maxRetriesPerRequest: null, retryStrategy: times => Math.min(times * 500, 5000) });
    const sub = pub.duplicate();
    clients.push(pub, sub);
    for (const client of clients) client.on("error", err => logger.warn({ err: err.message }, "Realtime Redis connection error"));
    await Promise.all(clients.map(client => client.connect()));
    server.adapter(createAdapter(pub, sub));
    logger.info("Realtime events fan out through Redis");
    return clients;
  } catch (err) {
    logger.warn({ err: err.message }, "Realtime Redis adapter unavailable; events stay on this instance");
    await Promise.all(clients.map(client => client.quit().catch(() => undefined)));
    return [];
  }
};

const attach = async (httpServer, options = {}) => {
  io = createServer(httpServer, options);
  adapterClients = await connectRedisAdapter(io);
  return io;
};

const close = async () => {
  if (io) {
    await new Promise(resolve => io.close(() => resolve()));
    io = null;
  }
  await Promise.all(adapterClients.map(client => client.quit().catch(() => undefined)));
  adapterClients = [];
};

// Outside a web process (the standalone job worker) there is no Socket.IO
// server; events are published through Redis to every API instance instead.
let emitter = null;
const target = () => {
  if (io) return io;
  if (!emitter && redisClient.status === "ready") {
    const { Emitter } = require("@socket.io/redis-emitter");
    emitter = new Emitter(redisClient);
  }
  return emitter;
};

const emitToUser = (userId, event, payload) => {
  const out = target();
  if (out && userId) out.to(userRoom(String(userId))).emit(event, payload);
};

const emitToUsers = (userIds, event, payload) => {
  const out = target();
  if (!out) return;
  const rooms = [...new Set((userIds || []).filter(Boolean).map(id => userRoom(String(id))))];
  if (rooms.length) out.to(rooms).emit(event, payload);
};

module.exports = { attach, close, emitToUser, emitToUsers, createServer, connectRedisAdapter, getServer: () => io };
