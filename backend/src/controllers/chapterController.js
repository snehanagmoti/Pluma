const mongoose = require("mongoose");
const Book = require("../models/Book");
const Chapter = require("../models/Chapter");
const redisClient = require("../config/redis");
const logger = require("../utils/logger");
const ChapterRevision = require("../models/ChapterRevision");
const revisions = require("../services/revisionService");
const {
  MAX_CHAPTERS_PER_BOOK,
  OUTLINE_FIELDS,
  buildChapterDocs,
  getOutline,
  getFullChapters,
  countWords,
  cleanTitle,
  cleanContent,
  cleanSummary,
} = require("../services/chapterService");

const dropBookCache = async bookId => {
  if (redisClient.status === "ready") await redisClient.del(`book:${bookId}`).catch(() => undefined);
};

// Loads the book with only the fields needed for access checks.
const loadBook = bookId => Book.findById(bookId).select("userId coAuthors privacy status chapterCount").lean();
const { canRead: canReadBook, canEdit, isBetaReader } = require("../services/bookAccess");
const canRead = (book, user) => canReadBook(book, user.id);

const withOwnedBook = handler => async (req, res) => {
  try {
    const book = await loadBook(req.params.id);
    if (!book) return res.status(404).json({ message: "Book not found" });
    if (!canEdit(book, req.user.id)) return res.status(403).json({ message: "You can only edit your own books" });
    return await handler(req, res, book);
  } catch (err) {
    logger.error({ err }, "Chapter write failed");
    return res.status(500).json({ message: "Failed to save chapter" });
  }
};

const syncChapterCount = async bookId => {
  const chapterCount = await Chapter.countDocuments({ book: bookId });
  await Book.updateOne({ _id: bookId }, { $set: { chapterCount } });
  await dropBookCache(bookId);
  return chapterCount;
};

// GET /books/:id/chapters            outline (title, order, word count)
// GET /books/:id/chapters?content=1  every chapter with text (owner only; the editor)
const listChapters = async (req, res) => {
  try {
    const book = await loadBook(req.params.id);
    if (!book) return res.status(404).json({ message: "Book not found" });
    if (!(await canRead(book, req.user))) return res.status(403).json({ message: "This book is private" });
    const wantsContent = ["1", "true"].includes(String(req.query.content));
    if (wantsContent && !canEdit(book, req.user.id)) return res.status(403).json({ message: "Only the authors can load every chapter at once" });
    const fullManuscript = canEdit(book, req.user.id) || await isBetaReader(book._id, req.user.id);
    const chapters = wantsContent ? await getFullChapters(book._id) : await getOutline(book._id, { includeScheduled: fullManuscript });
    res.status(200).json({ chapters });
  } catch (err) {
    logger.error({ err }, "List chapters failed");
    res.status(500).json({ message: "Failed to fetch chapters" });
  }
};

// GET /books/:id/chapters/:chapterId
const getChapter = async (req, res) => {
  try {
    const book = await loadBook(req.params.id);
    if (!book) return res.status(404).json({ message: "Book not found" });
    if (!(await canRead(book, req.user))) return res.status(403).json({ message: "This book is private" });
    const chapter = await Chapter.findOne({ _id: req.params.chapterId, book: book._id }).lean();
    const scheduled = chapter?.releaseAt && chapter.releaseAt > new Date();
    const hidden = scheduled && !canEdit(book, req.user.id) && !(await isBetaReader(book._id, req.user.id));
    if (!chapter || hidden) return res.status(404).json({ message: "Chapter not found" });
    res.set("Cache-Control", "private, max-age=0, must-revalidate");
    res.status(200).json(chapter);
  } catch (err) {
    logger.error({ err }, "Get chapter failed");
    res.status(500).json({ message: "Failed to fetch chapter" });
  }
};

// GET /books/:id/chapters/:chapterId/recap
// "Previously on…" for the chapter, built from the chapters before it.
const getChapterRecap = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.chapterId)) return res.status(400).json({ message: "Invalid chapter" });
    const book = await Book.findById(req.params.id).select("title userId coAuthors privacy aiRecaps").lean();
    if (!book) return res.status(404).json({ message: "Book not found" });
    if (!(await canRead(book, req.user))) return res.status(403).json({ message: "This book is private" });
    const chapter = await Chapter.findOne({ _id: req.params.chapterId, book: book._id }).select("order releaseAt").lean();
    const hidden = chapter?.releaseAt && chapter.releaseAt > new Date() && !canEdit(book, req.user.id) && !(await isBetaReader(book._id, req.user.id));
    if (!chapter || hidden) return res.status(404).json({ message: "Chapter not found" });
    const { getRecap } = require("../services/recapService");
    const recap = await getRecap(book, chapter);
    res.set("Cache-Control", "private, max-age=300");
    res.status(200).json({ recap: recap ? { text: recap.text, method: recap.method, updatedAt: recap.updatedAt } : null });
  } catch (err) {
    logger.error({ err }, "Chapter recap failed");
    res.status(500).json({ message: "Couldn't load the recap" });
  }
};

// POST /books/:id/chapters  { title?, content?, summary? }  appends a chapter
const createChapter = withOwnedBook(async (req, res, book) => {
  const last = await Chapter.findOne({ book: book._id }).select("order").sort({ order: -1 }).lean();
  const count = await Chapter.countDocuments({ book: book._id });
  if (count >= MAX_CHAPTERS_PER_BOOK) return res.status(400).json({ message: `A book can have at most ${MAX_CHAPTERS_PER_BOOK} chapters` });
  const order = last ? last.order + 1 : 0;
  const [doc] = buildChapterDocs(book._id, [req.body || {}], order);
  doc.title = cleanTitle(req.body?.title, `Chapter ${count + 1}`);
  const chapter = await Chapter.create(doc);
  await syncChapterCount(book._id);
  res.status(201).json(chapter.toObject());
});

// PATCH /books/:id/chapters/:chapterId  { title?, content?, summary?, version }
// Optimistic concurrency: the write only applies if `version` matches the
// stored one. A mismatch means another tab or device saved first; the
// client gets 409 with the current chapter and decides what to keep.
const updateChapter = withOwnedBook(async (req, res, book) => {
  const version = Number(req.body?.version);
  if (!Number.isInteger(version) || version < 1) return res.status(400).json({ message: "version is required" });
  const set = {};
  if (req.body.title !== undefined) set.title = cleanTitle(req.body.title, "Untitled chapter");
  if (req.body.content !== undefined) {
    if (String(req.body.content).length > Chapter.MAX_CHAPTER_CHARS) return res.status(413).json({ message: "This chapter is too long; split it into two" });
    set.content = cleanContent(req.body.content);
    set.wordCount = countWords(set.content);
  }
  if (req.body.summary !== undefined) set.summary = cleanSummary(req.body.summary);
  const unset = {};
  if (req.body.releaseAt !== undefined) {
    const release = parseReleaseAt(req.body.releaseAt);
    if (release === undefined) return res.status(400).json({ message: "releaseAt must be a date within the next year, or null" });
    set.releaseAt = release;
    if (release && release > new Date()) set.releasePending = true;
    else unset.releasePending = 1;
  }
  if (!Object.keys(set).length) return res.status(400).json({ message: "Nothing to update" });

  // Returns the chapter as it was, so a revision can be kept without
  // another read; the response is built from it plus the applied change.
  const previous = await Chapter.findOneAndUpdate(
    { _id: req.params.chapterId, book: book._id, version },
    { $set: set, $inc: { version: 1 }, ...(Object.keys(unset).length && { $unset: unset }) },
    { new: false, runValidators: true, projection: set.content !== undefined ? `${OUTLINE_FIELDS} content book` : OUTLINE_FIELDS }
  ).lean();
  if (previous) {
    if (set.content !== undefined && previous.content !== set.content) revisions.snapshotInBackground(previous);
    if (set.title !== undefined || set.releaseAt !== undefined) await dropBookCache(book._id);
    Book.updateOne({ _id: book._id }, { $currentDate: { updatedAt: true } }).exec().catch(() => undefined);
    return res.status(200).json({
      _id: previous._id,
      title: previous.title,
      order: previous.order,
      wordCount: previous.wordCount,
      releaseAt: set.releaseAt !== undefined ? set.releaseAt : previous.releaseAt ?? null,
      ...(set.title !== undefined && { title: set.title }),
      ...(set.wordCount !== undefined && { wordCount: set.wordCount }),
      version: previous.version + 1,
      updatedAt: new Date(),
    });
  }
  const current = await Chapter.findOne({ _id: req.params.chapterId, book: book._id }).lean();
  if (!current) return res.status(404).json({ message: "Chapter not found" });
  return res.status(409).json({ message: "This chapter was changed somewhere else", chapter: current });
});

// null/"" = visible now; a date = hidden from readers until then (max a year
// ahead). Returns undefined for anything invalid.
const MAX_SCHEDULE_MS = 366 * 86400000;
const parseReleaseAt = value => {
  if (value === null || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + MAX_SCHEDULE_MS) return undefined;
  return date;
};

// DELETE /books/:id/chapters/:chapterId
const deleteChapter = withOwnedBook(async (req, res, book) => {
  const count = await Chapter.countDocuments({ book: book._id });
  if (count <= 1) return res.status(400).json({ message: "A book needs at least one chapter" });
  const removed = await Chapter.findOneAndDelete({ _id: req.params.chapterId, book: book._id }).select("_id").lean();
  if (!removed) return res.status(404).json({ message: "Chapter not found" });
  await revisions.deleteForChapters([removed._id]);
  const chapterCount = await syncChapterCount(book._id);
  res.status(200).json({ deleted: removed._id, chapterCount });
});

// PUT /books/:id/chapters/order  { order: [chapterId, ...] }
const reorderChapters = withOwnedBook(async (req, res, book) => {
  const ids = Array.isArray(req.body?.order) ? req.body.order.map(String) : [];
  const existing = await Chapter.find({ book: book._id }).select("_id").lean();
  const known = new Set(existing.map(c => String(c._id)));
  if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every(id => known.has(id))) {
    return res.status(400).json({ message: "order must list every chapter exactly once" });
  }
  await Chapter.bulkWrite(ids.map((id, order) => ({ updateOne: { filter: { _id: id, book: book._id }, update: { $set: { order } } } })), { ordered: false });
  await dropBookCache(book._id);
  res.status(200).json({ chapters: await getOutline(book._id) });
});

// PUT /books/:id/chapters  { chapters: [...] }  replaces the whole manuscript
// (used when the AI story generator writes a fresh draft).
const replaceChapters = withOwnedBook(async (req, res, book) => {
  const list = Array.isArray(req.body?.chapters) ? req.body.chapters : [];
  if (!list.length) return res.status(400).json({ message: "chapters must not be empty" });
  if (list.length > MAX_CHAPTERS_PER_BOOK) return res.status(400).json({ message: `A book can have at most ${MAX_CHAPTERS_PER_BOOK} chapters` });
  const docs = buildChapterDocs(book._id, list);
  // Insert first, then delete the old set, so a failure never leaves the book empty.
  const inserted = await Chapter.insertMany(docs);
  const keep = inserted.map(c => c._id);
  const replaced = await Chapter.find({ book: book._id, _id: { $nin: keep } }).select("_id").lean();
  await Chapter.deleteMany({ book: book._id, _id: { $nin: keep } });
  await revisions.deleteForChapters(replaced.map(chapter => chapter._id));
  await syncChapterCount(book._id);
  res.status(200).json({ chapters: await getFullChapters(book._id) });
});

// GET /books/:id/chapters/:chapterId/revisions
const listChapterRevisions = withOwnedBook(async (req, res, book) => {
  const exists = await Chapter.exists({ _id: req.params.chapterId, book: book._id });
  if (!exists) return res.status(404).json({ message: "Chapter not found" });
  res.status(200).json({ revisions: await revisions.listRevisions(req.params.chapterId) });
});

// GET /books/:id/chapters/:chapterId/revisions/:revisionId
const getChapterRevision = withOwnedBook(async (req, res, book) => {
  const revision = await ChapterRevision.findOne({ _id: req.params.revisionId, chapter: req.params.chapterId, book: book._id }).lean();
  if (!revision) return res.status(404).json({ message: "Revision not found" });
  res.status(200).json(revision);
});

// POST /books/:id/chapters/:chapterId/revisions/:revisionId/restore  { version }
// Keeps the current text as a revision first, so a restore can be undone.
const restoreChapterRevision = withOwnedBook(async (req, res, book) => {
  const version = Number(req.body?.version);
  if (!Number.isInteger(version) || version < 1) return res.status(400).json({ message: "version is required" });
  const revision = await ChapterRevision.findOne({ _id: req.params.revisionId, chapter: req.params.chapterId, book: book._id }).lean();
  if (!revision) return res.status(404).json({ message: "Revision not found" });
  const current = await Chapter.findOne({ _id: req.params.chapterId, book: book._id }).lean();
  if (!current) return res.status(404).json({ message: "Chapter not found" });
  if (current.version !== version) return res.status(409).json({ message: "This chapter was changed somewhere else", chapter: current });
  await revisions.snapshot(current, { force: true, reason: "restore" });
  const restored = await Chapter.findOneAndUpdate(
    { _id: current._id, version },
    { $set: { title: revision.title, content: revision.content, wordCount: revision.wordCount }, $inc: { version: 1 } },
    { new: true }
  ).lean();
  if (!restored) return res.status(409).json({ message: "This chapter was changed somewhere else", chapter: await Chapter.findById(current._id).lean() });
  await dropBookCache(book._id);
  res.status(200).json(restored);
});

module.exports = {
  getChapterRecap,
  listChapterRevisions,
  getChapterRevision,
  restoreChapterRevision,
  listChapters,
  getChapter,
  createChapter,
  updateChapter,
  deleteChapter,
  reorderChapters,
  replaceChapters,
};
