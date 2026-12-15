const mongoose = require("mongoose");

// One document per signed-in device. Only hashes of refresh tokens are stored,
// so a database leak does not expose usable tokens.
const SessionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true },
  previousTokenHash: { type: String, default: null },
  rotatedAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true },
  absoluteExpiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
  revokedReason: { type: String, default: null, maxlength: 50 },
  userAgent: { type: String, default: "", maxlength: 300 },
  ip: { type: String, default: "", maxlength: 64 },
  lastUsedAt: { type: Date, default: Date.now },
}, { timestamps: true });

// MongoDB deletes sessions automatically once they expire.
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("Session", SessionSchema);
