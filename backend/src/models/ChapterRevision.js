const mongoose = require("mongoose");

// Earlier versions of a chapter, so writers can look back and restore.
// Autosave runs every few seconds, so a revision is kept at most once per
// REVISION_INTERVAL per chapter (plus before every restore), and only the
// newest MAX_REVISIONS per chapter are retained.
const ChapterRevisionSchema = new mongoose.Schema({
  chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", required: true },
  book: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true, index: true },
  title: { type: String, default: "" },
  content: { type: String, default: "" },
  wordCount: { type: Number, default: 0 },
  version: { type: Number, required: true },
  reason: { type: String, enum: ["autosave", "restore"], default: "autosave" },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

ChapterRevisionSchema.index({ chapter: 1, createdAt: -1 });

module.exports = mongoose.model("ChapterRevision", ChapterRevisionSchema);
