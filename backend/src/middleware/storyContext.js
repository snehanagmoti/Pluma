const mongoose = require("mongoose");
const Book = require("../models/Book");
const Chapter = require("../models/Chapter");

// Text kept from chapters the RAG prompt only skims (it uses a summary, or the
// first 300 characters when a chapter has no summary yet).
const SKIM_CHARS = 1200;

// Builds the manuscript context for AI writing requests on the server.
//
// The editor used to post every chapter's full text with each AI request,
// which hit the 160 KB AI payload limit once a book got long. Now it sends
// { bookId, currentChapterIdx, currentChapter } and this loads the rest from
// the database: titles and summaries for every chapter, full text only for
// the current and previous chapters, plus the saved Story Bible when the
// request didn't include an unsaved one. The client's live copy of the
// current chapter wins over the saved one, so unsaved typing is included.
// Requests that still send `chapters` themselves are passed through.
const hydrateStoryContext = async (req, res, next) => {
  const body = req.body || {};
  if (!body.bookId || Array.isArray(body.chapters)) return next();
  if (!mongoose.isValidObjectId(body.bookId)) return res.status(400).json({ message: "Invalid book" });
  try {
    const book = await Book.findById(body.bookId).select("userId storyContext").lean();
    if (!book) return res.status(404).json({ message: "Book not found" });
    if (book.userId !== req.user.id) return res.status(403).json({ message: "You can only use AI on your own books" });

    const outline = await Chapter.find({ book: book._id }).select("_id").sort({ order: 1 }).lean();
    const index = Math.min(Math.max(0, Number.parseInt(body.currentChapterIdx, 10) || 0), Math.max(0, outline.length - 1));
    const fullTextIds = [outline[index - 1]?._id, outline[index]?._id].filter(Boolean);
    const chapters = await Chapter.aggregate([
      { $match: { book: book._id } },
      { $sort: { order: 1 } },
      { $project: {
        title: 1,
        summary: 1,
        content: { $cond: [{ $in: ["$_id", fullTextIds] }, "$content", { $substrCP: ["$content", 0, SKIM_CHARS] }] },
      } },
    ]);

    const live = body.currentChapter;
    if (live && typeof live === "object" && chapters[index]) {
      for (const field of ["title", "content", "summary"]) {
        if (typeof live[field] === "string") chapters[index][field] = live[field];
      }
    }
    req.body.chapters = chapters;
    req.body.currentChapterIdx = index;
    if (!body.storyContext) req.body.storyContext = book.storyContext || {};
    return next();
  } catch (err) {
    return next(err);
  }
};

module.exports = { hydrateStoryContext };
