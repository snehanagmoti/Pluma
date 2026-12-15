// Moves chapters out of Book documents into the `chapters` collection
// (see src/models/Chapter.js). Idempotent and resumable.
const { splitEmbeddedChapters } = require("../../src/services/chapterService");

module.exports = {
  description: "Move embedded book chapters into their own collection",
  async up(db) {
    await db.collection("chapters").createIndex({ book: 1, order: 1 });
    const { books, chapters } = await splitEmbeddedChapters(db);
    // Books that never had a chapters array still need a count.
    const missing = await db.collection("books").updateMany({ chapterCount: { $exists: false } }, { $set: { chapterCount: 0 } });
    return `moved ${chapters} chapter(s) from ${books} book(s); ${missing.modifiedCount} book(s) had none`;
  },
};
