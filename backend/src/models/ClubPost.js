const mongoose = require("mongoose");

// A book-club discussion post, attached to one section of the reading plan.
// Sections stay hidden until the member has read that far (spoiler-safe).
const ClubPostSchema = new mongoose.Schema({
  group: { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true },
  section: { type: Number, min: 0, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  body: { type: String, required: true, maxlength: 2000 },
}, { timestamps: true });

ClubPostSchema.index({ group: 1, section: 1, createdAt: -1 });
ClubPostSchema.index({ user: 1 });

module.exports = mongoose.model("ClubPost", ClubPostSchema);
