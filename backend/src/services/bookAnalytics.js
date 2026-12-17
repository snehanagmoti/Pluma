// Writer analytics for one book: audience size, how far readers get
// (reach and drop-off per chapter), daily views, and what else the
// audience likes. Every query is index-backed and bounded; results are
// cached for a few minutes because authors refresh this page a lot.
const mongoose = require("mongoose");
const ReadingProgress = require("../models/ReadingProgress");
const LibraryItem = require("../models/LibraryItem");
const Interaction = require("../models/Interaction");
const Chapter = require("../models/Chapter");
const User = require("../models/User");

const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHED_BOOKS = 1000;
const AUDIENCE_SAMPLE = 1000;
const DAYS = 30;
const cache = new Map(); // bookId -> { expiresAt, value }

const reachByChapter = async (bookId, chapterCount) => {
  // Furthest chapter each reader got to, then a histogram of those.
  const rows = await ReadingProgress.aggregate([
    { $match: { book: bookId } },
    { $project: { furthest: { $max: [{ $ifNull: ["$chapterIndex", 0] }, { $max: { $ifNull: ["$completedChapters", []] } }] }, completed: 1 } },
    { $group: { _id: "$furthest", readers: { $sum: 1 }, completed: { $sum: { $cond: ["$completed", 1, 0] } } } },
  ]);
  const furthest = new Array(Math.max(1, chapterCount)).fill(0);
  let readers = 0;
  let completed = 0;
  for (const row of rows) {
    furthest[Math.min(furthest.length - 1, Math.max(0, row._id || 0))] += row.readers;
    readers += row.readers;
    completed += row.completed;
  }
  // reach[i] = readers who got at least to chapter i.
  const reach = new Array(furthest.length).fill(0);
  let running = 0;
  for (let i = furthest.length - 1; i >= 0; i -= 1) { running += furthest[i]; reach[i] = running; }
  return { readers, completed, reach };
};

const dailyViews = async canonicalId => {
  const since = new Date(Date.now() - DAYS * 86400000);
  const rows = await Interaction.aggregate([
    { $match: { canonicalId, event: "view", createdAt: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, views: { $sum: 1 }, readers: { $addToSet: "$user" } } },
    { $project: { views: 1, readers: { $size: "$readers" } } },
    { $sort: { _id: 1 } },
  ]);
  const byDay = new Map(rows.map(row => [row._id, row]));
  return Array.from({ length: DAYS }, (_, i) => {
    const day = new Date(Date.now() - (DAYS - 1 - i) * 86400000).toISOString().slice(0, 10);
    return { day, views: byDay.get(day)?.views || 0, readers: byDay.get(day)?.readers || 0 };
  });
};

// Favourite genres of the book's most recent readers: one indexed read of
// reader ids, then a single batched user lookup (much faster than $lookup
// per row).
const audienceGenres = async bookId => {
  const recent = await ReadingProgress.find({ book: bookId }).sort({ lastReadAt: -1 }).limit(AUDIENCE_SAMPLE).select("user -_id").lean();
  if (!recent.length) return [];
  const readers = await User.find({ _id: { $in: recent.map(row => row.user) } }).select("readingStats.favoriteGenres -_id").lean();
  const counts = new Map();
  for (const reader of readers) {
    for (const genre of new Set((reader.readingStats?.favoriteGenres || []).map(g => String(g).toLowerCase()))) {
      counts.set(genre, (counts.get(genre) || 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([genre, count]) => ({ genre, readers: count }));
};

const getBookAnalytics = async book => {
  const key = String(book._id);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const bookId = new mongoose.Types.ObjectId(key);
  const canonicalId = `pluma:${key}`;
  const chapters = await Chapter.find({ book: bookId }).select("title order wordCount releaseAt").sort({ order: 1 }).lean();
  const [progress, saves, daily, genres] = await Promise.all([
    reachByChapter(bookId, chapters.length),
    LibraryItem.countDocuments({ canonicalId }),
    dailyViews(canonicalId),
    audienceGenres(bookId),
  ]);
  const value = {
    totals: {
      views: book.views || 0,
      likes: book.likes?.length || 0,
      saves,
      readers: progress.readers,
      completed: progress.completed,
      completionRate: progress.readers ? progress.completed / progress.readers : 0,
    },
    chapters: chapters.map((chapter, i) => ({
      _id: chapter._id,
      title: chapter.title,
      wordCount: chapter.wordCount,
      releaseAt: chapter.releaseAt,
      reached: progress.reach[i] || 0,
      // Share of readers who reached this chapter but went no further.
      dropOff: progress.reach[i] ? ((progress.reach[i] - (progress.reach[i + 1] || 0)) / progress.reach[i]) : 0,
    })),
    daily,
    audienceGenres: genres,
    generatedAt: new Date(),
  };
  if (cache.size >= MAX_CACHED_BOOKS) cache.delete(cache.keys().next().value);
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
  return value;
};

const clearAnalyticsCache = () => cache.clear();

module.exports = { getBookAnalytics, clearAnalyticsCache };
