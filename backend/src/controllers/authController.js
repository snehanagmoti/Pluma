// src/controllers/authController.js
const logger = require("../utils/logger");
const User = require("../models/User");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const sessions = require("../services/sessionService");

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
// apiKeys.* are schema-level select:false. Excluding both the parent and its
// children produces a Mongo projection path collision, so only list top-level
// secrets here.
const PRIVATE_FIELDS = "-password -googleId";
// Profile pages only need card-level book data, never chapter text.
const BOOK_CARD_FIELDS = "title authorName cover genres rating ratingCount privacy status userId";

// Helper: sanitize user response (remove password)
const sanitizeUser = (user) => {
  const { password, googleId, apiKeys, ...userData } = user._doc || user;
  return userData;
};

const { z } = require("zod");

const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 12;
const INVALID_LOGIN = "Invalid email or password";
// Compared against when the account does not exist so that response timing
// does not reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync("pluma-timing-equaliser", 4);

const registerSchema = z.object({
  username: z.string().trim().min(3, "Username must be 3-30 characters").max(30, "Username must be 3-30 characters")
    .regex(/^[a-zA-Z0-9_.]+$/, "Username can only contain letters, numbers, dots and underscores"),
  email: z.string().trim().toLowerCase().max(50, "Email is too long").email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128, "Password is too long"),
});
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1).max(128),
});

const firstIssue = error => error.issues[0]?.message || "Invalid input";

// REGISTER
const registerUser = async (req, res) => {
  const parsed = registerSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ message: firstIssue(parsed.error) });
  const { username, email, password } = parsed.data;
  try {
    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    // Rely on the unique indexes rather than a find-then-insert check, which
    // races when two sign-ups for the same email arrive together.
    const user = await User.create({ username, email, password: hashedPassword, authProvider: "local" });
    const extras = await sessions.startSession(req, res, user);
    return res.status(201).json({ ...sanitizeUser(user.toObject()), ...extras, message: "Account created successfully!" });
  } catch (err) {
    if (err?.code === 11000) {
      const field = Object.keys(err.keyPattern || err.keyValue || {})[0];
      return res.status(409).json({ message: field === "username" ? "Username is already taken" : "Email is already registered" });
    }
    logger.error({ err }, "Register error");
    return res.status(500).json({ message: "Server error. Please try again." });
  }
};

// LOGIN
const loginUser = async (req, res) => {
  const parsed = loginSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ message: "Email and password are required" });
  const { email, password } = parsed.data;
  try {
    const user = await User.findOne({ email }).select("+password");
    if (user && user.authProvider === "google" && !user.password) {
      return res.status(400).json({ message: "This account uses Google sign-in. Use the Google button, or set a password in Settings after signing in." });
    }
    const validPassword = await bcrypt.compare(password, user?.password || DUMMY_HASH);
    if (!user || !validPassword) return res.status(401).json({ message: INVALID_LOGIN });

    const extras = await sessions.startSession(req, res, user);
    return res.status(200).json({ ...sanitizeUser(user.toObject()), ...extras });
  } catch (err) {
    logger.error({ err }, "Login error");
    return res.status(500).json({ message: "Server error. Please try again." });
  }
};

// GOOGLE AUTH
// Google proves the person owns the email, which a password sign-up never
// did (there is no email verification). So when a Google sign-in lands on an
// existing password account for the first time, that password is dropped and
// its sessions are ended: whoever registered the email first can't keep a
// way in. The owner can set a new password in Settings.
const USERNAME_ATTEMPTS = 5;
const usernameBase = (name, email) =>
  (String(name || email.split("@")[0]).toLowerCase().replace(/[^a-z0-9_.]/g, "") || "reader").slice(0, 22).padEnd(3, "0");

const verifyGoogleCredential = async credential => {
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID });
    return ticket.getPayload();
  } catch {
    return null;
  }
};

const linkGoogle = async (user, { googleId, picture }) => {
  const update = { $set: { googleId, authProvider: "google" } };
  if (!user.avatar && picture) update.$set.avatar = picture;
  if (user.password) update.$unset = { password: 1 };
  // Only link if nobody linked a Google account meanwhile.
  const linked = await User.findOneAndUpdate({ _id: user._id, googleId: { $exists: false } }, update, { new: true });
  if (linked && user.password) await sessions.revokeAllSessions(String(user._id), { reason: "google-link" });
  return linked;
};

const createGoogleUser = async ({ googleId, email, name, picture }) => {
  const base = usernameBase(name, email);
  for (let attempt = 0; attempt < USERNAME_ATTEMPTS; attempt += 1) {
    const username = attempt === 0 ? base : `${base}${crypto.randomInt(1000, 99999999)}`;
    try {
      return await User.create({ username, email, googleId, authProvider: "google", avatar: picture, profilePicture: picture });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      const field = Object.keys(err.keyPattern || err.keyValue || {})[0];
      // Same person signing in twice at once, or the email registered meanwhile.
      if (field !== "username") return null;
    }
  }
  throw new Error("Couldn't find a free username");
};

const googleAuth = async (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID) return res.status(503).json({ message: "Google sign-in isn't set up on this server." });
  const credential = typeof req.body?.credential === "string" ? req.body.credential : "";
  if (!credential || credential.length > 4096) return res.status(400).json({ message: "Google credential is required" });
  try {
    const payload = await verifyGoogleCredential(credential);
    if (!payload) return res.status(401).json({ message: "Google sign-in failed. Please try again." });
    const { sub: googleId, name, picture } = payload;
    const email = String(payload.email || "").toLowerCase();
    if (!email || payload.email_verified !== true) {
      return res.status(401).json({ message: "Your Google email address must be verified." });
    }

    let user = null;
    let created = false;
    for (let attempt = 0; attempt < 3 && !user; attempt += 1) {
      const existing = await User.findOne({ $or: [{ googleId }, { email }] }).select("+googleId +password");
      if (existing?.googleId) {
        // The email may belong to another account linked to a different
        // Google account; never cross over.
        if (existing.googleId !== googleId) return res.status(409).json({ message: "This email is linked to a different Google account." });
        user = existing;
      } else if (existing) {
        user = await linkGoogle(existing, { googleId, picture });
      } else {
        user = await createGoogleUser({ googleId, email, name, picture });
        created = Boolean(user);
      }
    }
    if (!user) return res.status(409).json({ message: "Please try signing in again." });

    const extras = await sessions.startSession(req, res, user);
    return res.status(created ? 201 : 200).json({ ...sanitizeUser(user.toObject ? user.toObject() : user), ...extras, created });
  } catch (err) {
    logger.error({ err }, "Google auth error");
    return res.status(500).json({ message: "Google authentication failed. Please try again." });
  }
};

// GET PROFILE
const getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user.id)
      .select(PRIVATE_FIELDS)
      .populate({ path: "library", select: BOOK_CARD_FIELDS })
      .populate({ path: "recommendedForYou", select: BOOK_CARD_FIELDS });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json(user);
  } catch (err) {
    logger.error({ err }, "Profile error");
    res.status(500).json({ message: "Server error" });
  }
};

// GET USER BY USERNAME
const getUserByUsername = async (req, res) => {
  try {
    const user = await User.findOne({ username: req.params.username })
      .select(PRIVATE_FIELDS);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json(user);
  } catch (err) {
    logger.error({ err }, "Get user error");
    res.status(500).json({ message: "Server error" });
  }
};

// REFRESH: rotates the refresh token and issues a new access token.
const refresh = async (req, res) => {
  try {
    const { user, body } = await sessions.refreshSession(req, res, id => User.findById(id).select(PRIVATE_FIELDS).lean());
    return res.status(200).json({ user: sanitizeUser(user), ...body });
  } catch (err) {
    sessions.clearAuthCookies(res);
    if (err.status === 401) return res.status(401).json({ message: "Please sign in again." });
    logger.error({ err }, "Refresh error");
    return res.status(500).json({ message: "Server error" });
  }
};

// LOGOUT: ends this device's session. Works even with an expired access token.
const logout = async (req, res) => {
  try {
    const raw = String(req.cookies?.[sessions.REFRESH_COOKIE] || req.body?.refreshToken || "");
    const sessionId = req.user?.sid || raw.split(".")[0];
    if (/^[a-f\d]{24}$/i.test(sessionId || "")) {
      const Session = require("../models/Session");
      await Session.updateOne({ _id: sessionId, revokedAt: null }, { revokedAt: new Date(), revokedReason: "logout" });
    }
  } catch (err) {
    logger.warn({ err }, "Logout revoke failed");
  }
  sessions.clearAuthCookies(res);
  return res.status(204).end();
};

// LOGOUT EVERYWHERE: revokes every session for the account.
const logoutAll = async (req, res) => {
  const revoked = await sessions.revokeAllSessions(req.user.id);
  sessions.clearAuthCookies(res);
  return res.status(200).json({ revoked });
};

const getSessions = async (req, res) => {
  const list = await sessions.listSessions(req.user.id);
  return res.status(200).json(list.map(item => ({ ...item, current: String(item._id) === String(req.user.sid) })));
};

const revokeOneSession = async (req, res) => {
  const revoked = await sessions.revokeSession(req.params.id, req.user.id, "revoked-by-user");
  if (!revoked) return res.status(404).json({ message: "Session not found" });
  return res.status(204).end();
};

module.exports = { registerUser, loginUser, googleAuth, getProfile, getUserByUsername, refresh, logout, logoutAll, getSessions, revokeOneSession };
