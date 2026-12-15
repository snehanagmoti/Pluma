#!/usr/bin/env node
// Backfills `status` on legacy books created before drafts existed, so public
// listings can use a pure equality filter. Idempotent and safe to re-run; it
// only touches documents that have no status. Run once per environment:
//   node scripts/migrations/001-backfill-book-status.js
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");

const run = async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const books = mongoose.connection.db.collection("books");
  const result = await books.updateMany(
    { status: { $exists: false } },
    [{ $set: { status: { $cond: [{ $eq: ["$privacy", "public"] }, "published", "draft"] } } }]
  );
  console.log(`Backfilled status on ${result.modifiedCount} book(s).`);
};

run()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
