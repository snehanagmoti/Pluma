// src/routes/auth.js
const router = require("express").Router();
const { verifyToken } = require("../middleware/auth");
const createRateLimiter = require("../middleware/rateLimiter");
const {
  registerUser,
  loginUser,
  googleAuth,
  getProfile,
  getUserByUsername
} = require("../controllers/authController");

// Brute-force protection: a per-IP budget for all credential endpoints, plus a
// tighter per-account budget on login so one email cannot be password-sprayed
// from many IPs. Limits are configurable for deployments behind shared NAT.
const authPerIp = createRateLimiter(Number(process.env.AUTH_RATE_LIMIT_PER_IP) || 30, 15 * 60, { name: "auth-ip", keyBy: req => req.ip });
const loginPerAccount = createRateLimiter(Number(process.env.LOGIN_RATE_LIMIT_PER_ACCOUNT) || 10, 15 * 60, {
  name: "login-account",
  keyBy: req => String(req.body?.email || "").trim().toLowerCase().slice(0, 100) || req.ip,
});

// Public Routes
router.post("/register", authPerIp, registerUser);
router.post("/login", authPerIp, loginPerAccount, loginUser);
router.post("/google", authPerIp, googleAuth);

// Protected Routes
router.get("/profile", verifyToken, getProfile);
router.get("/user/:username", verifyToken, getUserByUsername);

module.exports = router;