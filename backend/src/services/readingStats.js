// Reading goals, streaks, badges and the "year in books" recap.
const mongoose = require("mongoose");
const User = require("../models/User");
const Book = require("../models/Book");
const ReadingProgress = require("../models/ReadingProgress");

const DAY_MS = 86400000;
const MAX_RECAP_BOOKS = 1000;

// Day number in the reader's own time zone. `tzOffset` is what the browser's
// Date#getTimezoneOffset returns (minutes, UTC minus local).
const dayNumber = (tzOffset = 0, now = Date.now()) => {
  const offset = Math.max(-840, Math.min(840, Number(tzOffset) || 0));
  return Math.floor((now - offset * 60000) / DAY_MS);
};

// Counts a reading day. At most one write per user per day: the filter
// skips users already counted today, and the update is a single atomic
// pipeline, so parallel requests can't double-count.
const recordReadingDay = (userId, tzOffset) => {
  const today = dayNumber(tzOffset);
  return User.updateOne(
    { _id: userId, "readingStats.lastReadDay": { $ne: today } },
    [
      {
        $set: {
          "readingStats.readingStreak": {
            $cond: [{ $eq: ["$readingStats.lastReadDay", today - 1] }, { $add: [{ $ifNull: ["$readingStats.readingStreak", 0] }, 1] }, 1],
          },
        },
      },
      {
        $set: {
          "readingStats.lastReadDay": today,
          "readingStats.lastReadDate": "$$NOW",
          "readingStats.longestStreak": { $max: [{ $ifNull: ["$readingStats.longestStreak", 0] }, "$readingStats.readingStreak"] },
        },
      },
    ]
  );
};

// A streak only counts while it is unbroken: if the last reading day was
// before yesterday, the current streak is 0 (stored value is stale).
const currentStreak = (stats, tzOffset) => {
  if (!stats?.lastReadDay) return 0;
  return stats.lastReadDay >= dayNumber(tzOffset) - 1 ? stats.readingStreak || 0 : 0;
};

const BADGES = [
  { id: "first-book", label: "First book finished", test: s => s.lifetimeBooks >= 1 },
  { id: "five-books", label: "5 books finished", test: s => s.lifetimeBooks >= 5 },
  { id: "twenty-five-books", label: "25 books finished", test: s => s.lifetimeBooks >= 25 },
  { id: "hundred-books", label: "100 books finished", test: s => s.lifetimeBooks >= 100 },
  { id: "week-streak", label: "7-day streak", test: s => s.longestStreak >= 7 },
  { id: "month-streak", label: "30-day streak", test: s => s.longestStreak >= 30 },
  { id: "explorer", label: "Read 5 genres this year", test: s => s.genreCount >= 5 },
  { id: "goal-met", label: "Reached this year's goal", test: s => s.goal && s.finished >= s.goal },
];

const yearRecap = async (userId, year) => {
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));
  const rows = await ReadingProgress.find({
    user: userId,
    completed: true,
    $or: [{ completedAt: { $gte: start, $lt: end } }, { completedAt: { $exists: false }, updatedAt: { $gte: start, $lt: end } }],
  }).select("book completedAt updatedAt").sort({ updatedAt: -1 }).limit(MAX_RECAP_BOOKS).lean();
  const books = await Book.find({ _id: { $in: rows.map(row => row.book) } }).select("title authorName genres pages cover").lean();
  const byId = new Map(books.map(book => [String(book._id), book]));

  const months = new Array(12).fill(0);
  const genres = new Map();
  const authors = new Map();
  let pages = 0;
  const finished = [];
  for (const row of rows) {
    const book = byId.get(String(row.book));
    if (!book) continue;
    const at = row.completedAt || row.updatedAt;
    months[at.getUTCMonth()] += 1;
    pages += Math.max(0, Number(book.pages) || 0);
    for (const genre of new Set((book.genres || []).map(g => String(g).toLowerCase()))) genres.set(genre, (genres.get(genre) || 0) + 1);
    if (book.authorName) authors.set(book.authorName, (authors.get(book.authorName) || 0) + 1);
    finished.push({ _id: book._id, title: book.title, authorName: book.authorName, cover: book.cover, finishedAt: at });
  }
  const top = map => [...map].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count }));
  return { year, finished: finished.length, pages, months, topGenres: top(genres), topAuthors: top(authors), books: finished.slice(0, 60), genreCount: genres.size };
};

const getReadingStats = async (userId, { year, tzOffset } = {}) => {
  const thisYear = new Date().getUTCFullYear();
  const wanted = Number.isInteger(year) && year >= 2000 && year <= thisYear ? year : thisYear;
  const [user, recap] = await Promise.all([
    User.findById(userId).select("readingStats").lean(),
    yearRecap(new mongoose.Types.ObjectId(String(userId)), wanted),
  ]);
  const stats = user?.readingStats || {};
  const goal = stats.goalYear === wanted ? stats.goalBooks || null : null;
  const summary = {
    year: wanted,
    goal,
    finished: recap.finished,
    streak: currentStreak(stats, tzOffset),
    longestStreak: stats.longestStreak || 0,
    lifetimeBooks: stats.booksRead || 0,
  };
  const badges = BADGES.map(badge => ({ id: badge.id, label: badge.label, earned: Boolean(badge.test({ ...summary, genreCount: recap.genreCount })) }));
  return { ...summary, badges, recap };
};

const setYearlyGoal = (userId, books) =>
  User.updateOne({ _id: userId }, { $set: { "readingStats.goalYear": new Date().getUTCFullYear(), "readingStats.goalBooks": books } });

module.exports = { dayNumber, recordReadingDay, currentStreak, getReadingStats, setYearlyGoal };
