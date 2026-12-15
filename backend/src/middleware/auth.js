const jwt = require("jsonwebtoken");
const logger = require("../utils/logger");

const readToken = req => {
  const header = req.header("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : header.trim();
};

// Requires a valid JWT and attaches its payload to req.user.
const verifyToken = (req, res, next) => {
  if (!process.env.JWT_SECRET) {
    logger.error("JWT_SECRET is required");
    return res.status(503).json({ message: "Authentication is not configured" });
  }
  const token = readToken(req);
  if (!token) return res.status(401).json({ message: "Authentication required" });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

// Attaches req.user when a valid token is present but never rejects the
// request. Used ahead of the global rate limiter so signed-in users are
// limited per account instead of sharing an IP budget (campus, office, NAT).
const optionalAuth = (req, res, next) => {
  const token = readToken(req);
  if (token && process.env.JWT_SECRET) {
    try {
      req.user = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      // Invalid tokens are rejected later by verifyToken on protected routes.
    }
  }
  next();
};

module.exports = { verifyToken, optionalAuth };
