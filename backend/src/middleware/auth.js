const jwt = require("jsonwebtoken");
const logger = require("../utils/logger");
const { ACCESS_COOKIE } = require("../services/sessionService");

// Browsers authenticate with the httpOnly access cookie; scripts and API
// clients may send "Authorization: Bearer <token>" instead.
const readToken = req => {
  const header = req.get("Authorization") || "";
  if (header.startsWith("Bearer ")) return { token: header.slice(7).trim(), via: "bearer" };
  const cookie = req.cookies?.[ACCESS_COOKIE];
  return cookie ? { token: cookie, via: "cookie" } : { token: "", via: null };
};

const verify = token => jwt.verify(token, process.env.JWT_SECRET);

// Requires a valid access token and attaches its payload to req.user.
const verifyToken = (req, res, next) => {
  if (!process.env.JWT_SECRET) {
    logger.error("JWT_SECRET is required");
    return res.status(503).json({ message: "Authentication is not configured" });
  }
  const { token, via } = readToken(req);
  if (!token) return res.status(401).json({ message: "Authentication required" });
  try {
    req.user = verify(token);
    req.authVia = via;
    return next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

// Attaches req.user when a valid token is present but never rejects the
// request. Used ahead of the global rate limiter so signed-in users are
// limited per account instead of sharing an IP budget (campus, office, NAT).
const optionalAuth = (req, res, next) => {
  const { token, via } = readToken(req);
  if (token && process.env.JWT_SECRET) {
    try {
      req.user = verify(token);
      req.authVia = via;
    } catch {
      // Invalid tokens are rejected later by verifyToken on protected routes.
    }
  }
  next();
};

module.exports = { verifyToken, optionalAuth };
