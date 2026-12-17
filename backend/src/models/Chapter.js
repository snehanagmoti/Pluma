const mongoose = require("mongoose");

// Chapters live in their own collection instead of an array inside Book.
// A long novel would otherwise approach MongoDB's 16 MB document limit, and
// every autosave rewrote the whole manuscript. Now each save touches one
// chapter, guarded by `version` (optimistic concurrency) so two tabs or
// devices can't silently overwrite each other.
const MAX_CHAPTER_CHARS = 1_000_000; // ~150k words of HTML per chapter

const ChapterSchema = new mongoose.Schema(
  {
    book: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
    order: { type: Number, required: true, min: 0 },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    content: { type: String, default: "", maxlength: MAX_CHAPTER_CHARS },
    summary: { type: String, default: "", maxlength: 5000 }, // AI-generated summary used for RAG
    wordCount: { type: Number, default: 0, min: 0 },
    version: { type: Number, default: 1, min: 1 },
    // Serialized publishing: hidden from readers until this time (null =
    // visible now). releasePending is set while readers still need to be
    // told; the release sweeper clears it when it sends notifications.
    releaseAt: { type: Date, default: null },
    releasePending: { type: Boolean },
  },
  { timestamps: true }
);

// Outline reads (book page, reader, editor) and deletes are all by book.
ChapterSchema.index({ book: 1, order: 1 });
// The release sweeper: scheduled chapters whose time has come.
ChapterSchema.index({ releaseAt: 1 }, { partialFilterExpression: { releasePending: true } });

ChapterSchema.statics.MAX_CHAPTER_CHARS = MAX_CHAPTER_CHARS;

module.exports = mongoose.model("Chapter", ChapterSchema);
