const mongoose = require("mongoose");
const Chapter = require("../models/Chapter");

const MAX_CHAPTERS_PER_BOOK = 500;
const OUTLINE_FIELDS = "_id title order wordCount version updatedAt releaseAt";

// Chapters scheduled for later are hidden from readers until releaseAt.
const releasedFilter = (now = new Date()) => ({ $or: [{ releaseAt: null }, { releaseAt: { $lte: now } }] });

const countWords = html => {
  const text = String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim();
  return text ? text.split(/\s+/).length : 0;
};

const cleanTitle = (value, fallback) => String(value ?? "").trim().slice(0, 300) || fallback;
const cleanContent = value => String(value ?? "").slice(0, Chapter.MAX_CHAPTER_CHARS);
const cleanSummary = value => String(value ?? "").slice(0, 5000);

// Normalises client input into chapter documents for one book.
const buildChapterDocs = (bookId, chapters, startOrder = 0) =>
  (Array.isArray(chapters) ? chapters : []).slice(0, MAX_CHAPTERS_PER_BOOK).map((chapter, index) => {
    const content = cleanContent(chapter?.content);
    return {
      book: bookId,
      order: startOrder + index,
      title: cleanTitle(chapter?.title, `Chapter ${startOrder + index + 1}`),
      content,
      summary: cleanSummary(chapter?.summary),
      wordCount: countWords(content),
      version: 1,
    };
  });

const getOutline = (bookId, { includeScheduled = false } = {}) =>
  Chapter.find({ book: bookId, ...(includeScheduled ? {} : releasedFilter()) }).select(OUTLINE_FIELDS).sort({ order: 1 }).lean();

const getFullChapters = bookId =>
  Chapter.find({ book: bookId }).sort({ order: 1 }).lean();

const deleteChaptersForBooks = async bookIds => {
  const ids = bookIds.map(id => new mongoose.Types.ObjectId(String(id)));
  const ChapterRevision = require("../models/ChapterRevision");
  await Promise.all([
    ChapterRevision.deleteMany({ book: { $in: ids } }),
    require("../models/ChapterRecap").deleteMany({ book: { $in: ids } }),
  ]);
  return Chapter.deleteMany({ book: { $in: ids } });
};

// Moves chapters embedded in legacy Book documents into the chapters
// collection. Idempotent: the embedded subdocument _id is reused as the
// Chapter _id, so a re-run after a crash skips rows it already copied, and
// the embedded array is only removed once its chapters are safely stored.
// Works on the raw driver so it runs from migrations and seed scripts alike.
const splitEmbeddedChapters = async (db, { batchSize = 200, log = () => {} } = {}) => {
  const books = db.collection("books");
  const chaptersCol = db.collection("chapters");
  const cursor = books.find({ chapters: { $exists: true } }).project({ _id: 1, chapters: 1 }).batchSize(batchSize);
  let bookCount = 0;
  let chapterCount = 0;
  let pending = [];

  const flush = async () => {
    if (!pending.length) return;
    const docs = [];
    const bookUpdates = [];
    for (const book of pending) {
      const list = Array.isArray(book.chapters) ? book.chapters.slice(0, MAX_CHAPTERS_PER_BOOK) : [];
      list.forEach((chapter, index) => {
        const content = cleanContent(chapter?.content);
        const now = chapter?.createdAt || new Date();
        docs.push({
          _id: chapter?._id || new mongoose.Types.ObjectId(),
          book: book._id,
          order: index,
          title: cleanTitle(chapter?.title, `Chapter ${index + 1}`),
          content,
          summary: cleanSummary(chapter?.summary),
          wordCount: countWords(content),
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
      });
      bookUpdates.push({ updateOne: { filter: { _id: book._id }, update: { $set: { chapterCount: list.length }, $unset: { chapters: "" } } } });
    }
    if (docs.length) {
      try {
        await chaptersCol.insertMany(docs, { ordered: false });
      } catch (err) {
        // Duplicate keys mean an earlier run already copied those chapters.
        const onlyDuplicates = err?.code === 11000 || (err?.writeErrors || []).every(e => (e.code ?? e.err?.code) === 11000);
        if (!onlyDuplicates) throw err;
      }
    }
    await books.bulkWrite(bookUpdates, { ordered: false });
    bookCount += pending.length;
    chapterCount += docs.length;
    log(`split ${bookCount} book(s)`);
    pending = [];
  };

  for await (const book of cursor) {
    pending.push(book);
    if (pending.length >= batchSize) await flush();
  }
  await flush();
  return { books: bookCount, chapters: chapterCount };
};

module.exports = {
  MAX_CHAPTERS_PER_BOOK,
  OUTLINE_FIELDS,
  countWords,
  buildChapterDocs,
  getOutline,
  getFullChapters,
  deleteChaptersForBooks,
  splitEmbeddedChapters,
  releasedFilter,
  cleanTitle,
  cleanContent,
  cleanSummary,
};
