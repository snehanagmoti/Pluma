// Cookie-based sessions: a short-lived access JWT plus a rotating refresh token.
//
//  - Both live in httpOnly cookies, so page scripts (and any XSS) cannot read them.
//  - The access token (default 15 min) is verified statelessly on every request.
//  - The refresh token is opaque, stored hashed in the Session collection and
//    rotated on every use. Presenting an already-rotated token outside a short
//    grace window is treated as theft: the whole session is revoked.
//  - API clients that cannot use cookies (scripts, mobile) can opt in to tokens
//    in the response body with the header `X-Auth-Mode: bearer`.
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const Session = require("../models/Session");

const ACCESS_COOKIE = "pluma_at";
const REFRESH_COOKIE = "pluma_rt";
const ACCESS_TTL_SECONDS = Number(process.env.ACCESS_TOKEN_TTL_SECONDS) || 15 * 60;
const REFRESH_IDLE_DAYS = Number(process.env.REFRESH_TOKEN_IDLE_DAYS) || 30;
const REFRESH_ABSOLUTE_DAYS = Number(process.env.REFRESH_TOKEN_ABSOLUTE_DAYS) || 90;
// Several tabs share one cookie jar and may refresh at the same moment.
const ROTATION_GRACE_MS = 30_000;
const DAY_MS = 86_400_000;

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const newSecret = () => crypto.randomBytes(32).toString("base64url");
const secureCookies = () => process.env.COOKIE_SECURE === "true" || (process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false");

const cookieBase = () => ({
  httpOnly: true,
  secure: secureCookies(),
  sameSite: "lax",
  domain: process.env.COOKIE_DOMAIN || undefined,
});

// The secret as a cached KeyObject: given a plain string, jsonwebtoken first
// tries to parse it as a public key on every call, which showed up as ~3% of
// CPU under load. Pinning HS256 also rules out algorithm-confusion tricks.
let cachedKey = null;
let cachedSecret = null;
const jwtKey = () => {
  if (cachedSecret !== process.env.JWT_SECRET) {
    cachedSecret = process.env.JWT_SECRET;
    cachedKey = crypto.createSecretKey(Buffer.from(cachedSecret, "utf8"));
  }
  return cachedKey;
};
const verifyAccessToken = token => jwt.verify(token, jwtKey(), { algorithms: ["HS256"] });

const signAccessToken = (user, sessionId) => jwt.sign(
  { id: String(user._id), isAdmin: Boolean(user.isAdmin), sid: sessionId ? String(sessionId) : undefined },
  jwtKey(),
  { expiresIn: ACCESS_TTL_SECONDS, algorithm: "HS256" }
);

const wantsBearer = req => String(req.get("X-Auth-Mode") || "").toLowerCase() === "bearer";

const setAccessCookie = (res, accessToken) => {
  res.cookie(ACCESS_COOKIE, accessToken, { ...cookieBase(), path: "/api", maxAge: ACCESS_TTL_SECONDS * 1000 });
};
const setRefreshCookie = (res, refreshToken) => {
  res.cookie(REFRESH_COOKIE, refreshToken, { ...cookieBase(), path: "/api/auth", maxAge: REFRESH_IDLE_DAYS * DAY_MS });
};
const clearAuthCookies = res => {
  res.clearCookie(ACCESS_COOKIE, { ...cookieBase(), path: "/api" });
  res.clearCookie(REFRESH_COOKIE, { ...cookieBase(), path: "/api/auth" });
};

const parseRefreshToken = value => {
  const [id, secret] = String(value || "").split(".");
  if (!id || !secret || !/^[a-f\d]{24}$/i.test(id)) return null;
  return { id, secret };
};

/** Creates a session for a freshly authenticated user and sets cookies. Returns body extras. */
const startSession = async (req, res, user) => {
  const secret = newSecret();
  const now = Date.now();
  const session = await Session.create({
    user: user._id,
    tokenHash: hash(secret),
    expiresAt: new Date(now + REFRESH_IDLE_DAYS * DAY_MS),
    absoluteExpiresAt: new Date(now + REFRESH_ABSOLUTE_DAYS * DAY_MS),
    userAgent: String(req.get("User-Agent") || "").slice(0, 300),
    ip: String(req.ip || "").slice(0, 64),
  });
  const accessToken = signAccessToken(user, session._id);
  const refreshToken = `${session._id}.${secret}`;
  setAccessCookie(res, accessToken);
  setRefreshCookie(res, refreshToken);
  return wantsBearer(req) ? { token: accessToken, refreshToken } : {};
};

/**
 * Exchanges a refresh token for a new access token (and a rotated refresh token).
 * Resolves to { user, body } or throws an error with .status = 401.
 */
const refreshSession = async (req, res, loadUser) => {
  const parsed = parseRefreshToken(req.cookies?.[REFRESH_COOKIE] || req.body?.refreshToken);
  const unauthorized = message => Object.assign(new Error(message), { status: 401 });
  if (!parsed) throw unauthorized("No session");

  const session = await Session.findById(parsed.id);
  const now = Date.now();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now || session.absoluteExpiresAt.getTime() <= now) {
    throw unauthorized("Session expired");
  }

  const presented = hash(parsed.secret);
  let refreshToken = null;
  if (presented === session.tokenHash) {
    const secret = newSecret();
    session.previousTokenHash = session.tokenHash;
    session.tokenHash = hash(secret);
    session.rotatedAt = new Date(now);
    session.expiresAt = new Date(Math.min(now + REFRESH_IDLE_DAYS * DAY_MS, session.absoluteExpiresAt.getTime()));
    session.lastUsedAt = new Date(now);
    await session.save();
    refreshToken = `${session._id}.${secret}`;
  } else if (presented === session.previousTokenHash && session.rotatedAt && now - session.rotatedAt.getTime() < ROTATION_GRACE_MS) {
    // A parallel tab already rotated this token; keep its new cookie and only
    // hand out a fresh access token.
  } else {
    session.revokedAt = new Date(now);
    session.revokedReason = "refresh-token-reuse";
    await session.save();
    throw unauthorized("Session revoked");
  }

  const user = await loadUser(session.user);
  if (!user) {
    await Session.updateOne({ _id: session._id }, { revokedAt: new Date(), revokedReason: "user-missing" });
    throw unauthorized("Account not found");
  }
  const accessToken = signAccessToken(user, session._id);
  setAccessCookie(res, accessToken);
  if (refreshToken) setRefreshCookie(res, refreshToken);
  return { user, body: wantsBearer(req) ? { token: accessToken, ...(refreshToken ? { refreshToken } : {}) } : {} };
};

const revokeSession = async (sessionId, userId, reason = "logout") => {
  if (!sessionId) return 0;
  const result = await Session.updateOne({ _id: sessionId, user: userId, revokedAt: null }, { revokedAt: new Date(), revokedReason: reason });
  return result.modifiedCount;
};

const revokeAllSessions = async (userId, { exceptSessionId, reason = "logout-all" } = {}) => {
  const filter = { user: userId, revokedAt: null };
  if (exceptSessionId) filter._id = { $ne: exceptSessionId };
  const result = await Session.updateMany(filter, { revokedAt: new Date(), revokedReason: reason });
  return result.modifiedCount;
};

const listSessions = userId => Session.find({ user: userId, revokedAt: null, expiresAt: { $gt: new Date() } })
  .select("userAgent ip createdAt lastUsedAt expiresAt")
  .sort({ lastUsedAt: -1 })
  .limit(50)
  .lean();

module.exports = {
  ACCESS_COOKIE,
  verifyAccessToken,
  REFRESH_COOKIE,
  startSession,
  refreshSession,
  revokeSession,
  revokeAllSessions,
  listSessions,
  clearAuthCookies,
  signAccessToken,
};
