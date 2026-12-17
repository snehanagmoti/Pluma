// Stage 1 of the recommender: gather a few hundred candidates from several
// independent sources, each cheap and index-backed, then hand the union to
// the ranker. Every candidate remembers which sources proposed it.
//
//   popular    the most-viewed public books (shared by all readers, cached)
//   rising     books published in the last month, by views (shared, cached)
//   neighbors  item-item model: books co-shelved with this reader's favourites
//   following  newest books by authors the reader follows
//   classics   a fixed set of open-licence classics for cold start
const Book = require("../../models/Book");
const ItemNeighbors = require("../../models/ItemNeighbors");
const { CLASSICS } = require("../openLibraryService");

const POPULAR_POOL_SIZE = Number(process.env.REC_CANDIDATE_POOL_SIZE) || 350;
const RISING_POOL_SIZE = Number(process.env.REC_RISING_POOL_SIZE) || 150;
const RISING_WINDOW_DAYS = Number(process.env.REC_RISING_WINDOW_DAYS) || 30;
const POOL_TTL_MS = Number(process.env.REC_POOL_TTL_MS) || 60_000;
const SEED_LIMIT = Number(process.env.REC_SEED_ITEMS) || 30;
const NEIGHBOR_CANDIDATES = Number(process.env.REC_NEIGHBOR_CANDIDATES) || 200;
const FOLLOWING_CANDIDATES = 60;
const MAX_FOLLOWED_AUTHORS = 500;

// Only card-level fields: never chapter text, Story Bible or big arrays.
const CANDIDATE_PROJECTION = {
  title: 1, authorName: 1, desc: { $substrCP: [{ $ifNull: ["$desc", ""] }, 0, 400] }, genres: 1, cover: 1,
  rating: 1, ratingCount: 1, views: 1, addedByCount: 1, createdAt: 1, userId: 1, privacy: 1, status: 1, year: 1, language: 1,
  likesCount: { $size: { $ifNull: ["$likes", []] } },
  commentsCount: { $size: { $ifNull: ["$comments", []] } },
};
const PUBLIC = { privacy: "public", status: "published" };

const canonicalFor = book => book.canonicalId || (book.isExternal ? book._id : `pluma:${book._id}`);
const prepare = books => books.map(book => ({ ...book, canonicalId: canonicalFor(book) }));

// Shared pools are identical for every reader: load once per TTL per process.
const sharedPool = load => {
  let cache = { expiresAt: 0, promise: null };
  const get = () => {
    if (cache.promise && cache.expiresAt > Date.now()) return cache.promise;
    const promise = load().then(prepare);
    cache = { expiresAt: Date.now() + POOL_TTL_MS, promise };
    promise.catch(() => { cache = { expiresAt: 0, promise: null }; });
    return promise;
  };
  get.reset = () => { cache = { expiresAt: 0, promise: null }; };
  return get;
};

const popularPool = sharedPool(() => Book.aggregate([
  { $match: PUBLIC },
  { $sort: { views: -1, createdAt: -1 } },
  { $limit: POPULAR_POOL_SIZE },
  { $project: CANDIDATE_PROJECTION },
]));

const risingPool = sharedPool(() => Book.aggregate([
  { $match: { ...PUBLIC, createdAt: { $gte: new Date(Date.now() - RISING_WINDOW_DAYS * 86400000) } } },
  { $sort: { views: -1 } },
  { $limit: RISING_POOL_SIZE },
  { $project: CANDIDATE_PROJECTION },
]));

const resetSharedPools = () => { popularPool.reset(); risingPool.reset(); };

// Sums neighbour similarities over the reader's strongest positive books.
// Returns Map(canonicalId -> { score, because }) where `because` is the seed
// that contributed most, used for "Because you liked ..." explanations.
const lookupNeighbors = seedIds => ItemNeighbors.find({ _id: { $in: seedIds } }).lean();
const neighborScores = async (affinities, lookup = lookupNeighbors) => {
  const seeds = [...affinities].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]).slice(0, SEED_LIMIT);
  if (!seeds.length) return new Map();
  const docs = await lookup(seeds.map(([id]) => id));
  const seedWeight = new Map(seeds);
  const maxSeed = seeds[0][1];
  const scores = new Map();
  for (const doc of docs) {
    const weight = seedWeight.get(doc._id) / maxSeed;
    for (const { id, score } of doc.neighbors) {
      if (affinities.has(id)) continue;
      const contribution = weight * score;
      const entry = scores.get(id);
      if (!entry) scores.set(id, { score: contribution, because: doc._id, best: contribution });
      else {
        entry.score += contribution;
        if (contribution > entry.best) { entry.best = contribution; entry.because = doc._id; }
      }
    }
  }
  const top = [...scores].sort((a, b) => b[1].score - a[1].score).slice(0, NEIGHBOR_CANDIDATES);
  const max = top.length ? top[0][1].score : 1;
  return new Map(top.map(([id, entry]) => [id, { score: entry.score / max, because: entry.because }]));
};

const loadBooksById = async canonicalIds => {
  const plumaIds = canonicalIds.filter(id => id.startsWith("pluma:")).map(id => id.slice(6)).filter(id => /^[a-f\d]{24}$/i.test(id));
  const classics = CLASSICS.filter(book => canonicalIds.includes(canonicalFor(book)));
  if (!plumaIds.length) return classics;
  const mongoose = require("mongoose");
  const books = await Book.aggregate([
    { $match: { _id: { $in: plumaIds.map(id => new mongoose.Types.ObjectId(id)) }, ...PUBLIC } },
    { $project: CANDIDATE_PROJECTION },
  ]);
  return [...prepare(books), ...classics];
};

const followingPool = async followings => {
  if (!followings?.length) return [];
  const authors = followings.slice(-MAX_FOLLOWED_AUTHORS).map(String);
  const books = await Book.aggregate([
    { $match: { userId: { $in: authors }, ...PUBLIC } },
    { $sort: { createdAt: -1 } },
    { $limit: FOLLOWING_CANDIDATES },
    { $project: CANDIDATE_PROJECTION },
  ]);
  return prepare(books);
};

// Returns { candidates: Book[] with .sources, neighbors: Map }.
// `neighborLookup` swaps the model source (offline evaluation uses an
// in-memory model trained without the held-out books).
const gatherCandidates = async ({ affinities, followings = [], userId, neighborLookup }) => {
  const [popular, rising, neighbors, following] = await Promise.all([
    popularPool(),
    risingPool(),
    neighborScores(affinities, neighborLookup),
    followingPool(followings),
  ]);
  const byId = new Map();
  const add = (books, source) => {
    for (const book of books) {
      const id = book.canonicalId || canonicalFor(book);
      const existing = byId.get(id);
      if (existing) existing.sources.add(source);
      else byId.set(id, { ...book, canonicalId: id, sources: new Set([source]) });
    }
  };
  add(popular, "popular");
  add(rising, "rising");
  add(following, "following");
  add(prepare(CLASSICS), "classics");
  const missing = [...neighbors.keys()].filter(id => !byId.has(id));
  add(await loadBooksById(missing), "neighbors");
  for (const id of neighbors.keys()) byId.get(id)?.sources.add("neighbors");

  const ownId = String(userId);
  const candidates = [...byId.values()].filter(book => book.userId !== ownId);
  return { candidates, neighbors, followedAuthors: new Set(followings.map(String)) };
};

module.exports = { gatherCandidates, resetSharedPools, canonicalFor, CANDIDATE_PROJECTION };
