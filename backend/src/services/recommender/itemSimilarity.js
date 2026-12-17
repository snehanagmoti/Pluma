// Trains the item-item model: for every book, the books most often shelved by
// the same readers, scored by cosine similarity over reader sets.
//
//   score(i, j) = sum over shared readers of w(reader) / sqrt(n_i * n_j)
//
// where n_i is how many readers shelved i and w(reader) = 1 / log2(2 + shelf
// size) damps readers with huge shelves (they say little about any one pair).
//
// Scale: shelves are read once into compact integer arrays (each reader's most
// recent MAX_ITEMS_PER_USER books). Co-occurrence is then counted in shards of
// target books, so memory holds one shard's sparse rows at a time instead of
// the full item x item matrix. Locally: 500k shelf rows, 68k books, 20k
// readers. Past tens of millions of rows this moves to a batch engine (Spark
// or similar) writing the same ItemNeighbors documents.
const LibraryItem = require("../../models/LibraryItem");
const ItemNeighbors = require("../../models/ItemNeighbors");
const logger = require("../../utils/logger");

const MAX_ITEMS_PER_USER = Number(process.env.REC_TRAIN_ITEMS_PER_USER) || 100;
const TOP_K = Number(process.env.REC_NEIGHBORS_PER_ITEM) || 40;
const MIN_SUPPORT = Number(process.env.REC_MIN_CO_READERS) || 2;
const SHARD_COUNT = Number(process.env.REC_TRAIN_SHARDS) || 8;
const WRITE_BATCH = 1000;

const loadShelves = async ({ exclude } = {}) => {
  const ids = new Map(); // canonicalId -> int
  const names = [];
  const intern = id => {
    let index = ids.get(id);
    if (index === undefined) { index = names.length; ids.set(id, index); names.push(id); }
    return index;
  };
  const shelves = [];
  // Sorted by reader, newest first, so each reader's rows arrive together.
  const cursor = LibraryItem.find({}, { user: 1, canonicalId: 1, _id: 0 })
    .sort({ user: 1, createdAt: -1 })
    .lean()
    .cursor({ batchSize: 5000 });
  let currentUser = null;
  let shelf = [];
  const flush = () => { if (shelf.length > 1) shelves.push(Int32Array.from(shelf)); shelf = []; };
  for await (const row of cursor) {
    const user = String(row.user);
    if (user !== currentUser) { flush(); currentUser = user; }
    if (exclude?.has(`${user}|${row.canonicalId}`)) continue;
    if (shelf.length < MAX_ITEMS_PER_USER) shelf.push(intern(row.canonicalId));
  }
  flush();
  const readers = new Uint32Array(names.length);
  for (const items of shelves) for (const item of items) readers[item] += 1;
  return { shelves, names, readers };
};

const topNeighbors = (row, item, readers, names) => {
  const scored = [];
  for (const [other, weight] of row) {
    if (weight.count < MIN_SUPPORT) continue;
    scored.push({ id: names[other], score: weight.sum / Math.sqrt(readers[item] * readers[other]) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, TOP_K).map(entry => ({ id: entry.id, score: Number(entry.score.toFixed(5)) }));
};

// Options (offline evaluation): `exclude` is a Set of "userId|canonicalId"
// shelf rows to leave out; `write: false` returns the model as a Map instead
// of replacing the ItemNeighbors collection.
const trainItemNeighbors = async ({ shards = SHARD_COUNT, exclude, write = true } = {}) => {
  const startedAt = new Date();
  const timer = Date.now();
  const { shelves, names, readers } = await loadShelves({ exclude });
  const model = write ? null : new Map();
  const userWeights = shelves.map(items => 1 / Math.log2(2 + items.length));
  let written = 0;

  for (let shard = 0; shard < shards; shard += 1) {
    const rows = new Map(); // item in shard -> Map(other -> { sum, count })
    shelves.forEach((items, userIndex) => {
      const weight = userWeights[userIndex];
      for (const item of items) {
        if (item % shards !== shard) continue;
        let row = rows.get(item);
        if (!row) { row = new Map(); rows.set(item, row); }
        for (const other of items) {
          if (other === item) continue;
          const cell = row.get(other);
          if (cell) { cell.sum += weight; cell.count += 1; } else row.set(other, { sum: weight, count: 1 });
        }
      }
    });

    let ops = [];
    for (const [item, row] of rows) {
      const neighbors = topNeighbors(row, item, readers, names);
      if (!neighbors.length) continue;
      if (model) { model.set(names[item], { _id: names[item], savers: readers[item], neighbors }); continue; }
      ops.push({ replaceOne: { filter: { _id: names[item] }, replacement: { _id: names[item], savers: readers[item], neighbors, trainedAt: startedAt }, upsert: true } });
      if (ops.length >= WRITE_BATCH) { await ItemNeighbors.bulkWrite(ops, { ordered: false }); written += ops.length; ops = []; }
    }
    if (ops.length) { await ItemNeighbors.bulkWrite(ops, { ordered: false }); written += ops.length; }
  }

  if (model) return { model, readers: shelves.length, books: names.length, ms: Date.now() - timer };
  // Books that no longer have enough co-readers keep no stale neighbours.
  const { deletedCount } = await ItemNeighbors.deleteMany({ trainedAt: { $lt: startedAt } });
  const stats = { readers: shelves.length, books: names.length, written, removed: deletedCount, ms: Date.now() - timer };
  logger.info(stats, "Item-item recommender model trained");
  return stats;
};

module.exports = { trainItemNeighbors };
