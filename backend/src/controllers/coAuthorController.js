// Co-authors: writers the author adds to a book. They can edit chapters,
// alone or live together, but can't delete the book or change its privacy.
const mongoose = require("mongoose");
const Book = require("../models/Book");
const User = require("../models/User");
const redisClient = require("../config/redis");
const { createNotification } = require("../utils/notifications");
const logger = require("../utils/logger");

const MAX_CO_AUTHORS = 10;

const ownBook = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) { res.status(400).json({ message: "Invalid book" }); return null; }
  const book = await Book.findById(req.params.id).select("title userId coAuthors").lean();
  if (!book) { res.status(404).json({ message: "Book not found" }); return null; }
  if (book.userId !== req.user.id) { res.status(403).json({ message: "Only the author can manage co-authors" }); return null; }
  return book;
};

const dropBookCache = async bookId => {
  if (redisClient.status === "ready") await redisClient.del(`book:${bookId}`).catch(() => undefined);
};

const listCoAuthors = async (req, res) => {
  try {
    const book = await ownBook(req, res);
    if (!book) return undefined;
    const users = await User.find({ _id: { $in: book.coAuthors.filter(id => mongoose.isValidObjectId(id)) } }).select("username profilePic").lean();
    return res.status(200).json({ coAuthors: users, limit: MAX_CO_AUTHORS });
  } catch (err) {
    logger.error({ err }, "List co-authors failed");
    return res.status(500).json({ message: "Couldn't load co-authors" });
  }
};

const addCoAuthor = async (req, res) => {
  try {
    const book = await ownBook(req, res);
    if (!book) return undefined;
    const user = await User.findOne({ username: String(req.body.username || "").trim() }).select("_id username").lean();
    if (!user) return res.status(404).json({ message: "No writer with that username" });
    const id = String(user._id);
    if (id === book.userId) return res.status(400).json({ message: "You're already the author" });
    // Atomic: the size check and the add happen in one update.
    const updated = await Book.findOneAndUpdate(
      { _id: book._id, coAuthors: { $ne: id }, [`coAuthors.${MAX_CO_AUTHORS - 1}`]: { $exists: false } },
      { $addToSet: { coAuthors: id } },
      { new: true }
    ).select("_id").lean();
    if (!updated) {
      const already = book.coAuthors.includes(id);
      return res.status(409).json({ message: already ? `${user.username} is already a co-author` : `A book can have up to ${MAX_CO_AUTHORS} co-authors` });
    }
    await dropBookCache(book._id);
    const author = await User.findById(req.user.id).select("username").lean();
    await createNotification({
      recipient: user._id,
      actor: req.user.id,
      type: "coauthor_added",
      text: `${author?.username || "A writer"} added you as a co-author of “${book.title}”`,
      link: `/write/${book._id}`,
      entityId: book._id,
    });
    return res.status(201).json({ user });
  } catch (err) {
    logger.error({ err }, "Add co-author failed");
    return res.status(500).json({ message: "Couldn't add that co-author" });
  }
};

// The author removes a co-author, or a co-author leaves.
const removeCoAuthor = async (req, res) => {
  try {
    const { id, userId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(userId)) return res.status(400).json({ message: "Invalid request" });
    const book = await Book.findById(id).select("userId").lean();
    if (!book) return res.status(404).json({ message: "Book not found" });
    if (book.userId !== req.user.id && userId !== req.user.id) return res.status(403).json({ message: "Not allowed" });
    await Book.updateOne({ _id: id }, { $pull: { coAuthors: userId } });
    await dropBookCache(id);
    // Close any live editing session they still have open.
    require("../realtime/collab").evict(id, userId);
    return res.status(204).end();
  } catch (err) {
    logger.error({ err }, "Remove co-author failed");
    return res.status(500).json({ message: "Couldn't remove that co-author" });
  }
};

module.exports = { listCoAuthors, addCoAuthor, removeCoAuthor, MAX_CO_AUTHORS };
