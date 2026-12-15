// src/controllers/userController.js
const logger = require("../utils/logger");
const { deleteChaptersForBooks } = require("../services/chapterService");
const { invalidateRecommendations } = require("../services/recommendationService");
const { revokeAllSessions, clearAuthCookies } = require("../services/sessionService");
const User = require("../models/User");
const Book = require("../models/Book");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const Notification = require("../models/Notification");
const SocialPost = require("../models/SocialPost");
const Group = require("../models/Group");
const LibraryItem = require("../models/LibraryItem");
const ReadingProgress = require("../models/ReadingProgress");
const Interaction = require("../models/Interaction");

const PUBLIC_FIELDS = "-password -googleId";
const PROFILE_FIELDS = ["username", "email", "avatar", "profilePicture", "coverPicture", "bio", "isPrivate", "city", "from", "preferredLanguage"];

// Update User
const updateUser = async (req, res) => {
  if (req.user.id !== req.params.id && !req.user.isAdmin) {
    return res.status(403).json({ message: "You can only update your own account" });
  }

  try {
    const update = Object.fromEntries(
      PROFILE_FIELDS.filter(field => Object.prototype.hasOwnProperty.call(req.body, field))
        .map(field => [field, req.body[field]])
    );
    let passwordChanged = false;
    if (req.body.password) {
      const newPassword = String(req.body.password);
      if (newPassword.length < 8 || newPassword.length > 128) {
        return res.status(400).json({ message: "Password must be 8-128 characters" });
      }
      // Changing your own password requires the current one (when the account has one).
      if (req.user.id === req.params.id) {
        const existing = await User.findById(req.params.id).select("+password").lean();
        if (existing?.password) {
          const ok = await bcrypt.compare(String(req.body.currentPassword || ""), existing.password);
          if (!ok) return res.status(400).json({ message: "Current password is incorrect" });
        }
      }
      update.password = await bcrypt.hash(newPassword, Number(process.env.BCRYPT_ROUNDS) || 12);
      passwordChanged = true;
    }

    const user = await User.findByIdAndUpdate(req.params.id, { $set: update }, { new: true, runValidators: true })
      .select(PUBLIC_FIELDS);
    if (!user) return res.status(404).json({ message: "User not found" });
    // A new password signs out every other device.
    if (passwordChanged) {
      await revokeAllSessions(req.params.id, { exceptSessionId: req.user.id === req.params.id ? req.user.sid : undefined, reason: "password-changed" });
    }

    res.status(200).json(user);
  } catch (err) {
    logger.error({ err }, "Update user error");
    res.status(500).json({ message: "Failed to update profile" });
  }
};

// Delete User
const deleteUser = async (req, res) => {
  if (req.user.id !== req.params.id && !req.user.isAdmin) {
    return res.status(403).json({ message: "You can only delete your own account" });
  }

  try {
    const conversations = await Conversation.find({ participants: req.params.id }).select("_id").lean();
    const conversationIds = conversations.map(item => item._id);
    const ownBooks = await Book.find({ userId: req.params.id }).select("_id").lean();
    await Promise.all([
      deleteChaptersForBooks(ownBooks.map(book => book._id)),
      Book.deleteMany({ userId: req.params.id }),
      Message.deleteMany({ $or: [{ conversation: { $in: conversationIds } }, { sender: req.params.id }] }),
      Conversation.deleteMany({ _id: { $in: conversationIds } }),
      Notification.deleteMany({ $or: [{ recipient: req.params.id }, { actor: req.params.id }] }),
      SocialPost.deleteMany({ author: req.params.id }),
      // Targeted filters so deleting one account never rewrites every document.
      SocialPost.updateMany(
        { $or: [{ likes: req.params.id }, { reposts: req.params.id }, { "comments.user": req.params.id }] },
        { $pull: { likes: req.params.id, reposts: req.params.id, comments: { user: req.params.id } } }
      ),
      Group.updateMany({ members: req.params.id }, { $pull: { members: req.params.id } }),
      Group.deleteMany({ admin: req.params.id, members: { $size: 0 } }),
      LibraryItem.deleteMany({ user: req.params.id }),
      ReadingProgress.deleteMany({ user: req.params.id }),
      Interaction.deleteMany({ user: req.params.id }),
      User.updateMany({ $or: [{ followers: req.params.id }, { followings: req.params.id }] }, { $pull: { followers: req.params.id, followings: req.params.id } }),
      revokeAllSessions(req.params.id, { reason: "account-deleted" }),
    ]);
    await User.findByIdAndDelete(req.params.id);
    if (req.user.id === req.params.id) clearAuthCookies(res);
    res.status(200).json({ message: "Account deleted successfully" });
  } catch (err) {
    logger.error({ err }, "Delete user error");
    res.status(500).json({ message: "Failed to delete account" });
  }
};

// Get User
const getUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id).select(PUBLIC_FIELDS);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.status(200).json(user);
  } catch (err) {
    res.status(500).json({ message: "Server error" });
  }
};

// Add Book to Library
const addToLibrary = async (req, res) => {
  if (req.user.id !== req.params.id) {
    return res.status(403).json({ message: "You can only update your own library" });
  }
  try {
    const { bookId } = req.body;
    if (!mongoose.isValidObjectId(bookId)) return res.status(400).json({ message: "Invalid book" });
    const book = await Book.findOne({ _id: bookId, $or: [{ privacy: "public", status: "published" }, { userId: req.user.id }] }).lean();
    if (!book) return res.status(404).json({ message: "Book not found" });
    const result = await User.updateOne(
      { _id: req.params.id, library: { $ne: bookId } },
      { $addToSet: { library: bookId } }
    );
    if (!result.modifiedCount) {
      return res.status(400).json({ message: "Book already in library" });
    }
    await Promise.all([
      Book.findByIdAndUpdate(bookId, { $inc: { addedByCount: 1 } }),
      LibraryItem.updateOne(
        { user: req.user.id, canonicalId: `pluma:${bookId}` },
        { $set: { source: "pluma", book: bookId, status: "saved", snapshot: {
          title: book.title, authorName: book.authorName, desc: book.desc, cover: book.cover,
          genres: book.genres, rating: book.rating, ratingsCount: book.ratingCount,
        } } },
        { upsert: true }
      ),
      Interaction.create({ user: req.user.id, canonicalId: `pluma:${bookId}`, event: "save", context: "book-detail" }),
    ]);
    await invalidateRecommendations(req.user.id);
    const user = await User.findById(req.params.id).select("library").lean();
    res.status(200).json({ message: "Book added to library", library: user.library });
  } catch (err) {
    logger.error({ err }, "Add to library error");
    res.status(500).json({ message: "Failed to add book to library" });
  }
};

// Remove Book from Library
const removeFromLibrary = async (req, res) => {
  if (req.user.id !== req.params.id) {
    return res.status(403).json({ message: "You can only update your own library" });
  }
  try {
    const { bookId } = req.body;
    if (!mongoose.isValidObjectId(bookId)) return res.status(400).json({ message: "Invalid book" });
    const result = await User.updateOne({ _id: req.params.id, library: bookId }, { $pull: { library: bookId } });
    if (result.modifiedCount) {
      await Promise.all([
        Book.findByIdAndUpdate(bookId, [{ $set: { addedByCount: { $max: [0, { $subtract: ["$addedByCount", 1] }] } } }]),
        LibraryItem.deleteOne({ user: req.user.id, canonicalId: `pluma:${bookId}` }),
        Interaction.create({ user: req.user.id, canonicalId: `pluma:${bookId}`, event: "unsave", context: "library" }),
      ]);
    }
    await invalidateRecommendations(req.user.id);
    const user = await User.findById(req.params.id).select("library").lean();
    res.status(200).json({ message: "Book removed from library", library: user?.library || [] });
  } catch (err) {
    logger.error({ err }, "Remove from library error");
    res.status(500).json({ message: "Failed to remove book from library" });
  }
};

module.exports = {
  updateUser,
  deleteUser,
  getUser,
  addToLibrary,
  removeFromLibrary,
};
