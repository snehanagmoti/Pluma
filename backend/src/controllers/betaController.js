// Beta reading: an author invites readers by username to read a book (often
// a private draft) and collects chapter feedback from them.
const mongoose = require("mongoose");
const Book = require("../models/Book");
const Chapter = require("../models/Chapter");
const User = require("../models/User");
const BetaReader = require("../models/BetaReader");
const BetaComment = require("../models/BetaComment");
const ReadingProgress = require("../models/ReadingProgress");
const Notification = require("../models/Notification");
const { createNotification } = require("../utils/notifications");
const { isBetaReader } = require("../services/bookAccess");
const logger = require("../utils/logger");

const MAX_BETA_READERS = Number(process.env.MAX_BETA_READERS) || 100;
const PAGE_SIZE = 50;
const { REACTIONS } = BetaComment;

const handle = (label, fn) => async (req, res) => {
  try {
    return await fn(req, res);
  } catch (err) {
    logger.error({ err }, label);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};

const loadOwnBook = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) { res.status(400).json({ message: "Invalid book" }); return null; }
  const book = await Book.findById(req.params.id).select("title userId privacy").lean();
  if (!book) { res.status(404).json({ message: "Book not found" }); return null; }
  if (book.userId !== req.user.id) { res.status(403).json({ message: "Only the author can manage beta readers" }); return null; }
  return book;
};

// GET /books/:id/beta/readers (author): readers, how far each got, and how
// much feedback each left.
const listReaders = handle("List beta readers failed", async (req, res) => {
  const book = await loadOwnBook(req, res);
  if (!book) return undefined;
  const readers = await BetaReader.find({ book: book._id }).sort({ createdAt: 1 }).populate("reader", "username profilePic").lean();
  const ids = readers.map(entry => entry.reader?._id).filter(Boolean);
  const [progress, counts] = await Promise.all([
    ReadingProgress.find({ book: book._id, user: { $in: ids } }).select("user chapterIndex completed lastReadAt").lean(),
    BetaComment.aggregate([{ $match: { book: book._id, user: { $in: ids } } }, { $group: { _id: "$user", comments: { $sum: 1 } } }]),
  ]);
  const progressBy = new Map(progress.map(entry => [String(entry.user), entry]));
  const countBy = new Map(counts.map(entry => [String(entry._id), entry.comments]));
  res.status(200).json({
    limit: MAX_BETA_READERS,
    readers: readers.filter(entry => entry.reader).map(entry => ({
      user: entry.reader,
      status: entry.status,
      invitedAt: entry.createdAt,
      acceptedAt: entry.acceptedAt,
      progress: progressBy.get(String(entry.reader._id)) || null,
      comments: countBy.get(String(entry.reader._id)) || 0,
    })),
  });
});

// POST /books/:id/beta/readers { username, note? } (author)
const inviteReader = handle("Invite beta reader failed", async (req, res) => {
  const book = await loadOwnBook(req, res);
  if (!book) return undefined;
  const username = String(req.body.username || "").trim();
  if (!username) return res.status(400).json({ message: "Enter a username" });
  const reader = await User.findOne({ username }).select("_id username").lean();
  if (!reader) return res.status(404).json({ message: "No reader with that username" });
  if (String(reader._id) === req.user.id) return res.status(400).json({ message: "You can't invite yourself" });
  if (await BetaReader.countDocuments({ book: book._id }) >= MAX_BETA_READERS) {
    return res.status(409).json({ message: `A book can have up to ${MAX_BETA_READERS} beta readers` });
  }
  const note = String(req.body.note || "").slice(0, 300);
  const result = await BetaReader.updateOne(
    { book: book._id, reader: reader._id },
    { $setOnInsert: { status: "invited", note } },
    { upsert: true }
  );
  if (!result.upsertedCount) return res.status(409).json({ message: `${reader.username} is already invited` });
  const author = await User.findById(req.user.id).select("username").lean();
  await createNotification({
    recipient: reader._id,
    actor: req.user.id,
    type: "beta_invite",
    text: `${author?.username || "An author"} invited you to beta read “${book.title}”`,
    link: "/beta",
    entityId: book._id,
  });
  res.status(201).json({ user: reader, status: "invited" });
});

// DELETE /books/:id/beta/readers/:userId (author removes, or a reader leaves)
const removeReader = handle("Remove beta reader failed", async (req, res) => {
  const { id, userId } = req.params;
  if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(userId)) return res.status(400).json({ message: "Invalid request" });
  const book = await Book.findById(id).select("userId").lean();
  if (!book) return res.status(404).json({ message: "Book not found" });
  if (book.userId !== req.user.id && userId !== req.user.id) return res.status(403).json({ message: "Not allowed" });
  await BetaReader.deleteOne({ book: id, reader: userId });
  res.status(204).end();
});

// GET /beta/invites: books I've been invited to beta read.
const myInvites = handle("List beta invites failed", async (req, res) => {
  const entries = await BetaReader.find({ reader: req.user.id }).sort({ updatedAt: -1 }).limit(200)
    .populate("book", "title authorName cover genres chapterCount updatedAt").lean();
  res.status(200).json({
    invites: entries.filter(entry => entry.book).map(entry => ({ book: entry.book, status: entry.status, note: entry.note, invitedAt: entry.createdAt })),
  });
});

// POST /beta/invites/:bookId/accept
const acceptInvite = handle("Accept beta invite failed", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.bookId)) return res.status(400).json({ message: "Invalid book" });
  const entry = await BetaReader.findOneAndUpdate(
    { book: req.params.bookId, reader: req.user.id },
    { $set: { status: "accepted", acceptedAt: new Date() } },
    { new: true }
  ).lean();
  if (!entry) return res.status(404).json({ message: "Invite not found" });
  res.status(200).json({ status: entry.status });
});

// POST /books/:id/beta/comments { chapterId, body?, quote?, reaction? } (beta reader)
const addComment = handle("Add beta comment failed", async (req, res) => {
  const { chapterId } = req.body;
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(chapterId)) return res.status(400).json({ message: "Invalid request" });
  if (!(await isBetaReader(req.params.id, req.user.id))) return res.status(403).json({ message: "Only beta readers can leave feedback here" });
  const body = String(req.body.body || "").trim().slice(0, 2000);
  const quote = String(req.body.quote || "").trim().slice(0, 500);
  const reaction = REACTIONS.includes(req.body.reaction) ? req.body.reaction : null;
  if (!body && !reaction) return res.status(400).json({ message: "Write a comment or pick a reaction" });
  const [book, chapter] = await Promise.all([
    Book.findById(req.params.id).select("title userId").lean(),
    Chapter.exists({ _id: chapterId, book: req.params.id }),
  ]);
  if (!book || !chapter) return res.status(404).json({ message: "Chapter not found" });
  const comment = await BetaComment.create({ book: book._id, chapter: chapterId, user: req.user.id, body, quote, reaction });

  // At most one feedback notification per reader per book per hour.
  const recent = await Notification.exists({
    recipient: book.userId, actor: req.user.id, type: "beta_feedback", entityId: book._id,
    createdAt: { $gte: new Date(Date.now() - 3_600_000) },
  });
  if (!recent) {
    const reader = await User.findById(req.user.id).select("username").lean();
    await createNotification({
      recipient: book.userId,
      actor: req.user.id,
      type: "beta_feedback",
      text: `${reader?.username || "A beta reader"} left feedback on “${book.title}”`,
      link: `/beta/${book._id}`,
      entityId: book._id,
    });
  }
  res.status(201).json(comment.toObject());
});

// GET /books/:id/beta/comments?chapter=&status=open|resolved|all&before=
// Authors see everyone's feedback; beta readers see their own.
const listComments = handle("List beta comments failed", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid book" });
  const book = await Book.findById(req.params.id).select("userId").lean();
  if (!book) return res.status(404).json({ message: "Book not found" });
  const isAuthor = book.userId === req.user.id;
  if (!isAuthor && !(await isBetaReader(book._id, req.user.id))) return res.status(403).json({ message: "Not allowed" });

  const filter = { book: book._id };
  if (!isAuthor) filter.user = req.user.id;
  if (req.query.chapter && mongoose.isValidObjectId(req.query.chapter)) filter.chapter = req.query.chapter;
  if (req.query.status === "open") filter.resolved = false;
  else if (req.query.status === "resolved") filter.resolved = true;
  const before = req.query.before ? new Date(req.query.before) : null;
  if (before && !Number.isNaN(before.getTime())) filter.createdAt = { $lt: before };

  const comments = await BetaComment.find(filter).sort({ createdAt: -1 }).limit(PAGE_SIZE + 1)
    .populate("user", "username profilePic").populate("chapter", "title order").lean();
  const hasMore = comments.length > PAGE_SIZE;
  res.status(200).json({ comments: comments.slice(0, PAGE_SIZE), hasMore });
});

// PATCH /books/:id/beta/comments/:commentId { resolved } (author)
const updateComment = handle("Update beta comment failed", async (req, res) => {
  const book = await loadOwnBook(req, res);
  if (!book) return undefined;
  if (!mongoose.isValidObjectId(req.params.commentId)) return res.status(400).json({ message: "Invalid comment" });
  const comment = await BetaComment.findOneAndUpdate(
    { _id: req.params.commentId, book: book._id },
    { $set: { resolved: Boolean(req.body.resolved) } },
    { new: true }
  ).lean();
  if (!comment) return res.status(404).json({ message: "Comment not found" });
  res.status(200).json(comment);
});

// GET /books/:id/beta/summary (author): reactions and open comments per
// chapter, so the author can see where readers got hooked or lost.
const summary = handle("Beta summary failed", async (req, res) => {
  const book = await loadOwnBook(req, res);
  if (!book) return undefined;
  const [rows, chapters] = await Promise.all([
    BetaComment.aggregate([
      { $match: { book: book._id } },
      { $group: {
        _id: "$chapter",
        comments: { $sum: { $cond: [{ $gt: [{ $strLenCP: "$body" }, 0] }, 1, 0] } },
        open: { $sum: { $cond: [{ $and: [{ $eq: ["$resolved", false] }, { $gt: [{ $strLenCP: "$body" }, 0] }] }, 1, 0] } },
        ...Object.fromEntries(REACTIONS.map(reaction => [reaction, { $sum: { $cond: [{ $eq: ["$reaction", reaction] }, 1, 0] } }])),
      } },
    ]),
    Chapter.find({ book: book._id }).select("title order").sort({ order: 1 }).lean(),
  ]);
  const byChapter = new Map(rows.map(row => [String(row._id), row]));
  res.status(200).json({
    chapters: chapters.map(chapter => {
      const row = byChapter.get(String(chapter._id)) || {};
      return {
        _id: chapter._id,
        title: chapter.title,
        order: chapter.order,
        comments: row.comments || 0,
        open: row.open || 0,
        reactions: Object.fromEntries(REACTIONS.map(reaction => [reaction, row[reaction] || 0])),
      };
    }),
  });
});

module.exports = { listReaders, inviteReader, removeReader, myInvites, acceptInvite, addComment, listComments, updateComment, summary };
