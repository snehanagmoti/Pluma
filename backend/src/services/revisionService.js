// Chapter version history: when to snapshot, how much to keep.
const ChapterRevision = require("../models/ChapterRevision");
const logger = require("../utils/logger");

const REVISION_INTERVAL_MS = (Number(process.env.REVISION_INTERVAL_MINUTES) || 10) * 60_000;
const MAX_REVISIONS = Number(process.env.MAX_REVISIONS_PER_CHAPTER) || 50;
const LIST_FIELDS = "_id version title wordCount reason createdAt";

const prune = async chapterId => {
  const cutoff = await ChapterRevision.find({ chapter: chapterId }).sort({ createdAt: -1 }).skip(MAX_REVISIONS).limit(1).select("createdAt").lean();
  if (cutoff.length) await ChapterRevision.deleteMany({ chapter: chapterId, createdAt: { $lte: cutoff[0].createdAt } });
};

// Saves `previous` (the chapter as it was before a save) unless a revision of
// this chapter was kept within the last interval. `force` always keeps one.
const snapshot = async (previous, { force = false, reason = "autosave" } = {}) => {
  if (!force) {
    const recent = await ChapterRevision.exists({ chapter: previous._id, createdAt: { $gte: new Date(Date.now() - REVISION_INTERVAL_MS) } });
    if (recent) return null;
  }
  const revision = await ChapterRevision.create({
    chapter: previous._id,
    book: previous.book,
    title: previous.title,
    content: previous.content,
    wordCount: previous.wordCount,
    version: previous.version,
    reason,
  });
  await prune(previous._id);
  return revision;
};

// Fire-and-forget form for the autosave path: history must never fail a save.
const snapshotInBackground = previous => {
  snapshot(previous).catch(err => logger.warn({ err: err.message, chapter: String(previous._id) }, "Chapter revision not saved"));
};

const listRevisions = chapterId => ChapterRevision.find({ chapter: chapterId }).sort({ createdAt: -1 }).select(LIST_FIELDS).lean();
const deleteForChapters = chapterIds => ChapterRevision.deleteMany({ chapter: { $in: chapterIds } });
const deleteForBooks = bookIds => ChapterRevision.deleteMany({ book: { $in: bookIds } });

module.exports = { snapshot, snapshotInBackground, listRevisions, deleteForChapters, deleteForBooks, MAX_REVISIONS };
