// src/controllers/authController.js
const logger = require("../utils/logger");
const User = require("../models/User");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { OAuth2Client } = require("google-auth-library");

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
// apiKeys.* are schema-level select:false. Excluding both the parent and its
// children produces a Mongo projection path collision, so only list top-level
// secrets here.
const PRIVATE_FIELDS = "-password -googleId";
// Profile pages only need card-level book data, never chapter text.
const BOOK_CARD_FIELDS = "title authorName cover genres rating ratingCount privacy status userId";

// Helper: generate JWT token
const generateToken = (user) => {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is required");
  return jwt.sign(
    { id: user._id, isAdmin: user.isAdmin },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
};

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
    const token = generateToken(user);
    return res.status(201).json({ ...sanitizeUser(user.toObject()), token, message: "Account created successfully!" });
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
      return res.status(400).json({ message: "This account uses Google Sign-In. Please use the Google button." });
    }
    const validPassword = await bcrypt.compare(password, user?.password || DUMMY_HASH);
    if (!user || !validPassword) return res.status(401).json({ message: INVALID_LOGIN });

    const token = generateToken(user);
    return res.status(200).json({ ...sanitizeUser(user.toObject()), token });
  } catch (err) {
    logger.error({ err }, "Login error");
    return res.status(500).json({ message: "Server error. Please try again." });
  }
};

// GOOGLE AUTH
const googleAuth = async (req, res) => {
  try {
    const { credential } = req.body;

    if (!credential) {
      return res.status(400).json({ message: "Google credential is required" });
    }

    // Verify the Google token
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    const { sub: googleId, name, picture } = payload;
    const email = String(payload.email || "").toLowerCase();
    if (!email || payload.email_verified !== true) {
      return res.status(401).json({ message: "Your Google email address must be verified." });
    }

    // Check if user already exists
    let user = await User.findOne({ $or: [{ googleId }, { email }] }).select("+googleId");

    if (user) {
      // Update Google info if needed
      if (!user.googleId) {
        user.googleId = googleId;
        user.authProvider = "google";
        if (!user.avatar) user.avatar = picture;
        await user.save();
      }
    } else {
      // Create new user
      // Generate unique username from name
      const base = (String(name || email.split("@")[0]).toLowerCase().replace(/[^a-z0-9_.]/g, "") || "reader").slice(0, 22).padEnd(3, "0");
      let username = base;
      if (await User.exists({ username })) username = `${base}${crypto.randomInt(1000, 99999999)}`;

      user = new User({
        username,
        email,
        googleId,
        authProvider: "google",
        avatar: picture,
        profilePicture: picture,
      });
      await user.save();
    }

    const token = generateToken(user);

    res.status(200).json({ ...sanitizeUser(user), token });
  } catch (err) {
    logger.error({ err }, "Google auth error");
    res.status(500).json({ message: "Google authentication failed. Please try again." });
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

module.exports = { registerUser, loginUser, googleAuth, getProfile, getUserByUsername };
