// Background job handlers. Every handler must be idempotent: BullMQ retries
// failed jobs, and a job may run twice if a worker dies mid-way.
const mongoose = require("mongoose");
const logger = require("../utils/logger");

const NOTIFICATION_CHUNK = 500;

// Notifies many recipients (e.g. every member of a channel) in chunks, so a
// 50k-member channel never builds one giant insert or blocks a request.
const fanOutNotifications = async ({ recipients = [], actor = null, type, text, link = "", entityId = null }) => {
  const Notification = require("../models/Notification");
  const realtime = require("../realtime");
  const unique = [...new Set(recipients.map(String))].filter(id => id && id !== String(actor || ""));
  let delivered = 0;
  for (let i = 0; i < unique.length; i += NOTIFICATION_CHUNK) {
    const chunk = unique.slice(i, i + NOTIFICATION_CHUNK);
    const created = await Notification.insertMany(chunk.map(recipient => ({ recipient, actor, type, text, link, entityId })), { ordered: false });
    for (const notification of created) realtime.emitToUser(notification.recipient, "notification:new", notification.toObject());
    delivered += created.length;
  }
  return { delivered };
};

// Removes everything an account owned after the account itself is deleted.
// The user row and sessions go synchronously in the request; this cleanup can
// touch millions of rows for a prolific account, so it runs here with retries.
const purgeUserData = async ({ userId }) => {
  if (!mongoose.isValidObjectId(userId)) throw new Error("purgeUserData: invalid userId");
  const models = name => require(`../models/${name}`);
  const [Book, Conversation, Message, Notification, SocialPost, Group, LibraryItem, ReadingProgress, Interaction, User, BetaReader, BetaComment, ClubPost] =
    ["Book", "Conversation", "Message", "Notification", "SocialPost", "Group", "LibraryItem", "ReadingProgress", "Interaction", "User", "BetaReader", "BetaComment", "ClubPost"].map(models);
  const { deleteChaptersForBooks } = require("../services/chapterService");

  const books = await Book.find({ userId }).select("_id").lean();
  await deleteChaptersForBooks(books.map(book => book._id));
  const conversations = await Conversation.find({ participants: userId }).select("_id").lean();
  const conversationIds = conversations.map(item => item._id);
  await Promise.all([
    Book.deleteMany({ userId }),
    Message.deleteMany({ $or: [{ conversation: { $in: conversationIds } }, { sender: userId }] }),
    Conversation.deleteMany({ _id: { $in: conversationIds } }),
    Notification.deleteMany({ $or: [{ recipient: userId }, { actor: userId }] }),
    SocialPost.deleteMany({ author: userId }),
    // Targeted filters so deleting one account never rewrites every document.
    SocialPost.updateMany(
      { $or: [{ likes: userId }, { reposts: userId }, { "comments.user": userId }] },
      { $pull: { likes: userId, reposts: userId, comments: { user: userId } } }
    ),
    Group.updateMany({ members: userId }, { $pull: { members: userId } }),
    LibraryItem.deleteMany({ user: userId }),
    ReadingProgress.deleteMany({ user: userId }),
    Interaction.deleteMany({ user: userId }),
    BetaReader.deleteMany({ $or: [{ reader: userId }, { book: { $in: books.map(book => book._id) } }] }),
    ClubPost.deleteMany({ user: userId }),
    BetaComment.deleteMany({ $or: [{ user: userId }, { book: { $in: books.map(book => book._id) } }] }),
    User.updateMany({ $or: [{ followers: userId }, { followings: userId }] }, { $pull: { followers: userId, followings: userId } }),
  ]);
  await Group.deleteMany({ admin: userId, members: { $size: 0 } });
  logger.info({ userId, books: books.length }, "Purged deleted account data");
  return { books: books.length };
};

// Rebuilds the item-item recommender model from every reader's shelf.
// Idempotent: each run replaces the model and removes stale rows.
const trainRecommender = async () => {
  const { trainItemNeighbors } = require("../services/recommender/itemSimilarity");
  return trainItemNeighbors();
};

// Serialized publishing: tells readers when a scheduled chapter goes live.
// Runs every minute. Each chapter is claimed atomically (releasePending is
// cleared by exactly one worker), so many instances never double-notify.
const RELEASE_BATCH = 100;
const RECIPIENT_BATCH = 5000;
const releaseDueChapters = async () => {
  const Chapter = require("../models/Chapter");
  const Book = require("../models/Book");
  const User = require("../models/User");
  const LibraryItem = require("../models/LibraryItem");
  const { createNotifications } = require("../utils/notifications");
  const redisClient = require("../config/redis");
  let released = 0;
  for (; released < RELEASE_BATCH; released += 1) {
    const chapter = await Chapter.findOneAndUpdate(
      { releasePending: true, releaseAt: { $lte: new Date() } },
      { $unset: { releasePending: 1 } },
      { new: true, projection: { book: 1, title: 1 } }
    ).lean();
    if (!chapter) break;
    const book = await Book.findById(chapter.book).select("title userId authorName privacy status").lean();
    if (redisClient.status === "ready") await redisClient.del(`book:${chapter.book}`).catch(() => undefined);
    if (!book || book.privacy !== "public" || book.status !== "published") continue;
    // Followers of the author, plus readers who have the book on their shelf,
    // streamed and queued in batches so a bestseller never builds one huge job.
    const notify = recipients => createNotifications({
      recipients,
      actor: mongoose.isValidObjectId(book.userId) ? book.userId : null,
      type: "new_chapter",
      text: `New chapter of ${book.title}: ${chapter.title}`.slice(0, 240),
      link: `/reader/${book._id}`,
      entityId: book._id,
    });
    const author = mongoose.isValidObjectId(book.userId) ? await User.findById(book.userId).select("followers").lean() : null;
    const seen = new Set((author?.followers || []).map(String));
    if (seen.size) await notify([...seen]);
    let batch = [];
    for await (const item of LibraryItem.find({ canonicalId: `pluma:${book._id}` }).select("user").lean().cursor({ batchSize: 1000 })) {
      const id = String(item.user);
      if (seen.has(id)) continue;
      batch.push(id);
      if (batch.length >= RECIPIENT_BATCH) { await notify(batch); batch = []; }
    }
    if (batch.length) await notify(batch);
  }
  return { released };
};

module.exports = {
  "notifications.fanout": fanOutNotifications,
  "users.purge": purgeUserData,
  "recs.trainNeighbors": trainRecommender,
  "chapters.releaseDue": releaseDueChapters,
  "clubs.announce": () => require("../controllers/clubController").announceSections(),
};
