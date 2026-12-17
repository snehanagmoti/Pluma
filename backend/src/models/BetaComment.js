const mongoose = require("mongoose");

// Feedback from a beta reader on a chapter: optionally anchored to a quoted
// passage, with an optional quick reaction so the author can see where
// readers were hooked, confused or bored.
const REACTIONS = ["hooked", "loved", "confused", "bored"];

const BetaCommentSchema = new mongoose.Schema({
  book: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
  chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  quote: { type: String, maxlength: 500, default: "" },
  body: { type: String, maxlength: 2000, default: "" },
  reaction: { type: String, enum: [...REACTIONS, null], default: null },
  resolved: { type: Boolean, default: false },
}, { timestamps: true });

// Author's inbox (open first, newest first) and per-chapter threads.
BetaCommentSchema.index({ book: 1, resolved: 1, createdAt: -1 });
BetaCommentSchema.index({ book: 1, chapter: 1, createdAt: -1 });
BetaCommentSchema.index({ user: 1, book: 1, createdAt: -1 });

module.exports = mongoose.model("BetaComment", BetaCommentSchema);
module.exports.REACTIONS = REACTIONS;
