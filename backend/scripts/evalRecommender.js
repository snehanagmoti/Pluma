#!/usr/bin/env node
// Offline evaluation: hold out each sampled reader's most recently shelved
// book, train the item-item model without those rows, replay the
// recommender on the remaining history, and measure how often the held-out
// book is recommended.
//
//   npm run rec:eval -- --users 500 --k 24
//
// Reports HitRate@k, MRR@k and catalog coverage for the trending baseline and
// both experiment variants. Read-only: the live model is not touched.
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const User = require("../src/models/User");
const LibraryItem = require("../src/models/LibraryItem");
const Interaction = require("../src/models/Interaction");
const { trainItemNeighbors } = require("../src/services/recommender/itemSimilarity");
const { recommendFor } = require("../src/services/recommendationService");

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) => {
  if (arg.startsWith("--")) pairs.push([arg.slice(2), all[i + 1]]);
  return pairs;
}, []));
const SAMPLE = Number(args.users) || 500;
const K = Number(args.k) || 24;
const MIN_SHELF = 5;

(async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is required");
  await mongoose.connect(process.env.MONGO_URI);

  const sampled = await LibraryItem.aggregate([
    { $group: { _id: "$user", n: { $sum: 1 } } },
    { $match: { n: { $gte: MIN_SHELF } } },
    { $sample: { size: SAMPLE } },
  ]);
  const holdout = new Map();
  for (const { _id } of sampled) {
    const [latest] = await LibraryItem.find({ user: _id }).sort({ createdAt: -1 }).limit(1).lean();
    if (latest?.canonicalId.startsWith("pluma:")) holdout.set(String(_id), latest);
  }
  const exclude = new Set([...holdout].map(([user, item]) => `${user}|${item.canonicalId}`));
  console.log(`Holding out the newest book of ${holdout.size} readers; training without them...`);
  const { model, ms } = await trainItemNeighbors({ exclude, write: false });
  console.log(`Model: ${model.size} books with neighbours (${(ms / 1000).toFixed(1)}s)`);
  const neighborLookup = async ids => ids.map(id => model.get(id)).filter(Boolean);

  // "no-model" is the personalised ranker without item-item candidates: the
  // recommender as it was before the model existed.
  const noModel = async () => [];
  const runs = { trending: { mode: "trending", variant: "trending" }, "no-model": { mode: "personalized", variant: "control", neighborLookup: noModel }, control: { mode: "personalized", variant: "control" }, treatment: { mode: "personalized", variant: "treatment" } };
  const results = Object.fromEntries(Object.keys(runs).map(name => [name, { hits: 0, rr: 0, items: new Set() }]));
  const started = Date.now();

  for (const [userId, held] of holdout) {
    const before = held.createdAt;
    const [user, libraryItems, interactions] = await Promise.all([
      User.findById(userId).select({ readingStats: 1, followings: { $slice: -500 } }).lean(),
      LibraryItem.find({ user: userId, _id: { $ne: held._id } }).sort({ createdAt: -1 }).limit(1000)
        .populate({ path: "book", select: "title authorName genres cover rating ratingCount", options: { lean: true } }).lean(),
      Interaction.find({ user: userId, createdAt: { $lt: before }, event: { $ne: "impression" }, canonicalId: { $ne: held.canonicalId } })
        .sort({ createdAt: -1 }).limit(500).lean(),
    ]);
    const state = { userId, user, libraryItems, interactions };
    for (const [name, options] of Object.entries(runs)) {
      const { books } = await recommendFor(state, { neighborLookup, ...options, limit: K });
      const rank = books.findIndex(book => book.canonicalId === held.canonicalId);
      if (rank >= 0) { results[name].hits += 1; results[name].rr += 1 / (rank + 1); }
      books.forEach(book => results[name].items.add(book.canonicalId));
    }
  }

  const n = holdout.size || 1;
  console.log(`\nEvaluated ${holdout.size} readers in ${((Date.now() - started) / 1000).toFixed(1)}s (k = ${K})`);
  console.log("variant     HitRate@k   MRR@k    distinct books shown");
  for (const [name, r] of Object.entries(results)) {
    console.log(`${name.padEnd(10)}  ${(r.hits / n * 100).toFixed(1).padStart(6)}%   ${(r.rr / n).toFixed(4)}   ${r.items.size}`);
  }
})()
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
