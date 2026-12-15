// src/routes/auth.js
const router = require("express").Router();
const { verifyToken } = require("../middleware/auth");
const createRateLimiter = require("../middleware/rateLimiter");
const {
  registerUser,
  loginUser,
  googleAuth,
  getProfile,
  getUserByUsername,
  refresh,
  logout,
  logoutAll,
  getSessions,
  revokeOneSession,
} = require("../controllers/authController");
const { optionalAuth } = require("../middleware/auth");
const { validateObjectIdParam } = require("../middleware/validateObjectId");

router.param("id", validateObjectIdParam);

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

// Session lifecycle
// Refresh runs every few minutes per signed-in tab, so it is limited per
// session rather than per IP (many users can share one IP).
const refreshPerSession = createRateLimiter(Number(process.env.REFRESH_RATE_LIMIT_PER_SESSION) || 60, 15 * 60, {
  name: "auth-refresh",
  keyBy: req => String(req.cookies?.pluma_rt || req.body?.refreshToken || "").split(".")[0].slice(0, 24) || req.ip,
});
router.post("/refresh", refreshPerSession, refresh);
router.post("/logout", optionalAuth, logout);
router.post("/logout-all", verifyToken, logoutAll);
router.get("/sessions", verifyToken, getSessions);
router.delete("/sessions/:id", verifyToken, revokeOneSession);

// Protected Routes
router.get("/profile", verifyToken, getProfile);
router.get("/user/:username", verifyToken, getUserByUsername);

module.exports = router;