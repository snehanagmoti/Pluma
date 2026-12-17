const mongoose = require("mongoose");
const Book = require("../models/Book");
const ReadingProgress = require("../models/ReadingProgress");
const Interaction = require("../models/Interaction");
const User = require("../models/User");
const logger = require("../utils/logger");
const { canRead } = require("../services/bookAccess");
const { recordReadingDay, getReadingStats, setYearlyGoal } = require("../services/readingStats");

const getProgress = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.bookId)) return res.status(400).json({ message: "Invalid book" });
  const progress = await ReadingProgress.findOne({ user: req.user.id, book: req.params.bookId }).lean();
  res.status(200).json({ progress: progress || { chapterIndex: 0, scrollPercent: 0, completedChapters: [], completed: false } });
};

const saveProgress = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.bookId)) return res.status(400).json({ message: "Invalid book" });
  const book = await Book.findById(req.params.bookId).select("chapterCount genres pages privacy userId").lean();
  if (!book || !(await canRead(book, req.user.id))) return res.status(404).json({ message: "Book not found" });
  const maxChapter = Math.max(0, (book.chapterCount || 1) - 1);
  const chapterIndex = Math.min(maxChapter, Math.max(0, Number(req.body.chapterIndex) || 0));
  const scrollPercent = Math.min(100, Math.max(0, Number(req.body.scrollPercent) || 0));
  const completed = Boolean(req.body.completed || (chapterIndex === maxChapter && scrollPercent >= 95));
  const existing = await ReadingProgress.findOne({ user: req.user.id, book: book._id }).select("completed").lean();
  const justFinished = completed && !existing?.completed;
  const progress = await ReadingProgress.findOneAndUpdate(
    { user: req.user.id, book: book._id },
    { $set: { chapterIndex, scrollPercent, completed, lastReadAt: new Date(), ...(justFinished && { completedAt: new Date() }) }, ...(scrollPercent >= 95 ? { $addToSet: { completedChapters: chapterIndex } } : {}) },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  // Cheap after the first save of the day: the update's filter matches nothing.
  await recordReadingDay(req.user.id, req.body.tzOffset).catch(err => logger.warn({ err: err.message }, "Reading streak update failed"));
  if (justFinished) {
    await Promise.all([
      User.updateOne({ _id: req.user.id }, { $inc: { "readingStats.booksRead": 1, "readingStats.totalPagesRead": Math.max(0, Number(book.pages) || 0) }, $set: { "readingStats.lastReadDate": new Date() }, $addToSet: { "readingStats.favoriteGenres": { $each: (book.genres || []).slice(0, 3) } } }),
      Interaction.create({ user: req.user.id, canonicalId: `pluma:${book._id}`, event: "complete", context: "reader" }),
    ]);
  }
  res.status(200).json({ progress });
};

// GET /reading/stats/summary?year=2026&tzOffset=-330
const getStats = async (req, res) => {
  const year = req.query.year === undefined ? undefined : Number(req.query.year);
  res.set("Cache-Control", "private, no-store");
  res.status(200).json(await getReadingStats(req.user.id, { year, tzOffset: req.query.tzOffset }));
};

// PUT /reading/stats/goal { books }  this year's goal
const updateGoal = async (req, res) => {
  const books = Number(req.body.books);
  if (!Number.isInteger(books) || books < 1 || books > 1000) return res.status(400).json({ message: "Goal must be between 1 and 1000 books" });
  await setYearlyGoal(req.user.id, books);
  res.status(200).json({ goal: books });
};

module.exports = { getProgress, saveProgress, getStats, updateGoal };
