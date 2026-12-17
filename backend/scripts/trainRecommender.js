#!/usr/bin/env node
// Rebuilds the item-item recommender model now (the API also does this on a
// schedule; see REC_TRAIN_EVERY_HOURS).
//   npm run rec:train
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const { trainItemNeighbors } = require("../src/services/recommender/itemSimilarity");

(async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is required");
  await mongoose.connect(process.env.MONGO_URI);
  const stats = await trainItemNeighbors();
  console.log(`Trained on ${stats.readers} readers and ${stats.books} books in ${(stats.ms / 1000).toFixed(1)}s: ${stats.written} books have neighbours, ${stats.removed} stale rows removed.`);
})()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
