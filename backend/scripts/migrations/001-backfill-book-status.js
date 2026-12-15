// Backfills `status` on legacy books created before drafts existed, so public
// listings can use a pure equality filter. Idempotent.
module.exports = {
  description: "Give legacy books an explicit status",
  async up(db) {
    const result = await db.collection("books").updateMany(
      { status: { $exists: false } },
      [{ $set: { status: { $cond: [{ $eq: ["$privacy", "public"] }, "published", "draft"] } } }]
    );
    return `backfilled ${result.modifiedCount} book(s)`;
  },
};
