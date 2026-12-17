const mongoose = require("mongoose");

// "Previously on…" text shown before a chapter, built from the chapters
// before it. Shared by every reader of the book, so a recap is generated
// once per chapter (and again only when an earlier chapter changes), not
// once per reader.
const ChapterRecapSchema = new mongoose.Schema({
  book: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
  chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", required: true },
  sourceHash: { type: String, required: true }, // fingerprint of the earlier chapters
  text: { type: String, required: true, maxlength: 3000 },
  method: { type: String, enum: ["ai", "summaries"], required: true },
}, { timestamps: true });

ChapterRecapSchema.index({ chapter: 1 }, { unique: true });
ChapterRecapSchema.index({ book: 1 });

module.exports = mongoose.model("ChapterRecap", ChapterRecapSchema);
