const mongoose = require("mongoose");
const Book = require("../models/Book");
const User = require("../models/User");
const LibraryItem = require("../models/LibraryItem");
const Interaction = require("../models/Interaction");
const { CLASSICS } = require("./openLibraryService");
const recommendationCache = require("./recommendationCache");

// Only card-level fields are ever needed to rank and render a recommendation.
// Never load chapter text, Story Bible, canvas or unbounded arrays here: with
// hundreds of candidates per request that would be megabytes of reads.
const CANDIDATE_POOL_SIZE = Number(process.env.REC_CANDIDATE_POOL_SIZE) || 350;
const CANDIDATE_PROJECTION = {
  title: 1, authorName: 1, desc: { $substrCP: [{ $ifNull: ["$desc", ""] }, 0, 400] }, genres: 1, cover: 1,
  rating: 1, ratingCount: 1, views: 1, addedByCount: 1, createdAt: 1, userId: 1, privacy: 1, status: 1, year: 1, language: 1,
  likesCount: { $size: { $ifNull: ["$likes", []] } },
  commentsCount: { $size: { $ifNull: ["$comments", []] } },
};
const LIBRARY_BOOK_FIELDS = "title authorName genres cover rating ratingCount";

const clamp01 = value => Math.min(1, Math.max(0, Number(value) || 0));
const normalizeWords = values => (values || []).map(value => String(value).trim().toLowerCase()).filter(Boolean);
const canonicalFor = book => book.canonicalId || (book.isExternal ? book._id : `pluma:${book._id}`);

const genreSet = book => book._genreSet || (book._genreSet = new Set(normalizeWords(book.genres)));
const similarity = (left, right) => {
  const a = genreSet(left);
  const b = genreSet(right);
  const union = new Set([...a, ...b]);
  const intersection = [...a].filter(value => b.has(value)).length;
  const genreSimilarity = union.size ? intersection / union.size : 0;
  const authorSimilarity = left.authorName && right.authorName && left.authorName.toLowerCase() === right.authorName.toLowerCase() ? 1 : 0;
  return 0.8 * genreSimilarity + 0.2 * authorSimilarity;
};

const buildProfile = (items, user) => {
  const genres = new Map();
  const authors = new Map();
  const add = (map, value, weight = 1) => map.set(value, (map.get(value) || 0) + weight);
  for (const item of items) {
    const book = item.book || item.snapshot || {};
    normalizeWords(book.genres).forEach(genre => add(genres, genre, item.status === "finished" ? 1.5 : 1));
    if (book.authorName) add(authors, book.authorName.toLowerCase(), item.status === "finished" ? 1.5 : 1);
  }
  normalizeWords(user?.readingStats?.favoriteGenres).forEach(genre => add(genres, genre, 0.75));
  const maxGenre = Math.max(1, ...genres.values());
  const maxAuthor = Math.max(1, ...authors.values());
  return {
    genres: new Map([...genres].map(([key, value]) => [key, value / maxGenre])),
    authors: new Map([...authors].map(([key, value]) => [key, value / maxAuthor])),
  };
};

// Collaborative signal: readers who share books with this reader ("peers")
// vote for the other books on their shelves, weighted by overlap.
//
// Cost is bounded regardless of how popular a book is: we look at only the
// reader's most recent saves and only the most recent savers of each (an
// index-backed query per book), rather than scanning every saver of a
// bestseller. Peer votes are summed inside MongoDB so only a few hundred
// small rows come back. A precomputed item-item model is the next step
// (see the roadmap); this keeps the live path fast until then.
const SEED_ITEMS = Number(process.env.REC_CF_SEED_ITEMS) || 20;
const SAVERS_PER_ITEM = Number(process.env.REC_CF_SAVERS_PER_ITEM) || 100;
const MAX_PEERS = Number(process.env.REC_CF_MAX_PEERS) || 100;
const MAX_COLLABORATIVE_ITEMS = 500;
const collaborativeScores = async (savedItems, userId) => {
  const saved = savedItems.map(item => item.canonicalId);
  if (!saved.length) return new Map();
  const seeds = [...savedItems]
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, SEED_ITEMS)
    .map(item => item.canonicalId);
  const saverLists = await Promise.all(seeds.map(canonicalId => LibraryItem.find({ canonicalId })
    .sort({ createdAt: -1 })
    .limit(SAVERS_PER_ITEM)
    .select({ user: 1, _id: 0 })
    .lean()));
  const overlap = new Map();
  const self = String(userId);
  for (const savers of saverLists) {
    for (const { user } of savers) {
      const id = String(user);
      if (id !== self) overlap.set(id, (overlap.get(id) || 0) + 1);
    }
  }
  if (!overlap.size) return new Map();
  const peers = [...overlap].sort((a, b) => b[1] - a[1]).slice(0, MAX_PEERS);
  const peerIds = peers.map(([id]) => new mongoose.Types.ObjectId(id));
  const peerWeights = peers.map(([, count]) => count / seeds.length);
  const rows = await LibraryItem.aggregate([
    { $match: { user: { $in: peerIds }, canonicalId: { $nin: saved } } },
    { $project: {
      canonicalId: 1,
      weight: { $multiply: [
        { $arrayElemAt: [peerWeights, { $indexOfArray: [peerIds, "$user"] }] },
        { $cond: [{ $eq: ["$status", "finished"] }, 1.35, 1] },
      ] },
    } },
    { $group: { _id: "$canonicalId", score: { $sum: "$weight" } } },
    { $sort: { score: -1 } },
    { $limit: MAX_COLLABORATIVE_ITEMS },
  ]);
  const max = Math.max(1, ...rows.map(row => row.score));
  return new Map(rows.map(row => [row._id, row.score / max]));
};

// The popular candidate pool is identical for every reader, so it is loaded
// once and shared for a short TTL instead of re-queried on every request.
const POOL_TTL_MS = Number(process.env.REC_POOL_TTL_MS) || 60_000;
let poolCache = { expiresAt: 0, promise: null };
const loadCandidatePool = () => {
  if (poolCache.promise && poolCache.expiresAt > Date.now()) return poolCache.promise;
  const promise = Book.aggregate([
    { $match: { privacy: "public", status: "published" } },
    { $sort: { views: -1, createdAt: -1 } },
    { $limit: CANDIDATE_POOL_SIZE },
    { $project: CANDIDATE_PROJECTION },
  ]).then(books => books.map(book => ({ ...book, _genreSet: new Set(normalizeWords(book.genres)) })));
  poolCache = { expiresAt: Date.now() + POOL_TTL_MS, promise };
  promise.catch(() => { poolCache = { expiresAt: 0, promise: null }; });
  return promise;
};
const resetCandidatePool = () => { poolCache = { expiresAt: 0, promise: null }; };

const rankCandidates = ({ candidates, savedIds, profile, collaborative, negativeIds, mode }) => {
  const popularityValues = candidates.map(book => Math.log1p((book.views || 0) + (book.addedByCount || 0) * 4 + (book.likesCount ?? book.likes?.length ?? 0) * 3 + (book.ratingsCount || 0)));
  const maxPopularity = Math.max(1, ...popularityValues);
  return candidates
    .filter(book => !savedIds.has(canonicalFor(book)) && !negativeIds.has(canonicalFor(book)))
    .map((book, index) => {
      const genres = normalizeWords(book.genres);
      const genreAffinity = genres.length ? Math.max(0, ...genres.map(genre => profile.genres.get(genre) || 0)) : 0;
      const authorAffinity = profile.authors.get(String(book.authorName || "").toLowerCase()) || 0;
      const content = clamp01(0.78 * genreAffinity + 0.22 * authorAffinity);
      const collaborativeScore = collaborative.get(canonicalFor(book)) || 0;
      const popularity = popularityValues[index] / maxPopularity;
      const rating = clamp01((Number(book.rating) || 0) / 5);
      const ratingsCount = Math.max(0, Number(book.ratingCount ?? book.ratingsCount) || 0);
      const quality = clamp01(((ratingsCount / (ratingsCount + 25)) * rating) + ((25 / (ratingsCount + 25)) * 0.72));
      const ageDays = book.createdAt ? Math.max(0, (Date.now() - new Date(book.createdAt).getTime()) / 86400000) : 3650;
      const freshness = book.isExternal ? 0.2 : Math.exp(-ageDays / 240);
      const novelty = 1 - popularity;
      const exploration = profile.genres.size === 0 ? 0.8 : genres.some(genre => !profile.genres.has(genre)) ? 0.75 : 0.25;
      const weights = mode === "trending"
        ? { content: 0.12, collaborative: 0.12, quality: 0.2, popularity: 0.44, freshness: 0.12, novelty: 0, exploration: 0 }
        : { content: 0.3, collaborative: 0.23, quality: 0.14, popularity: 0.09, freshness: 0.08, novelty: 0.08, exploration: 0.08 };
      const score = Object.entries(weights).reduce((sum, [key, weight]) => sum + ({ content, collaborative: collaborativeScore, quality, popularity, freshness, novelty, exploration }[key] * weight), 0);
      const reasons = [];
      if (genreAffinity > 0.45 && genres.length) reasons.push(`Matches your interest in ${genres.find(genre => profile.genres.has(genre)) || genres[0]}`);
      if (collaborativeScore > 0.2) reasons.push("Loved by readers with similar libraries");
      if (quality > 0.7) reasons.push("Strong reader quality signals");
      if (popularity > 0.65) reasons.push("Trending with the Pluma community");
      if (!reasons.length) reasons.push(profile.genres.size ? "A fresh pick to broaden your shelf" : "A highly regarded place to start");
      return { ...book, canonicalId: canonicalFor(book), recommendation: { score: Number(score.toFixed(4)), reasons: reasons.slice(0, 2), signals: { content, collaborative: collaborativeScore, quality, popularity, freshness, novelty } } };
    })
    .sort((a, b) => b.recommendation.score - a.recommendation.score);
};

// Greedy maximal-marginal-relevance reranking avoids a monotonous shelf of the
// same author/genre while retaining most of the personalized relevance.
// Each candidate's redundancy (max similarity to anything already chosen) is
// updated incrementally, so this is O(pool x limit) rather than O(pool x limit^2).
const diversify = (ranked, limit) => {
  const selected = [];
  const remaining = ranked.slice(0, Math.max(80, limit * 4));
  const redundancy = new Float64Array(remaining.length);
  const taken = new Uint8Array(remaining.length);
  while (selected.length < limit && selected.length < remaining.length) {
    let bestIndex = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      if (taken[i]) continue;
      const score = 0.88 * remaining[i].recommendation.score - 0.12 * redundancy[i];
      if (score > bestScore) { bestScore = score; bestIndex = i; }
    }
    taken[bestIndex] = 1;
    const chosen = remaining[bestIndex];
    selected.push(chosen);
    for (let i = 0; i < remaining.length; i += 1) {
      if (!taken[i]) redundancy[i] = Math.max(redundancy[i], similarity(remaining[i], chosen));
    }
  }
  return selected.map(({ _genreSet, ...book }) => book);
};

const getRecommendations = async (userId, { limit = 24, mode = "personalized", useCache = true } = {}) => {
  const safeLimit = Math.min(48, Math.max(1, Number(limit) || 24));
  const cacheField = `${mode}:${safeLimit}`;
  if (useCache) {
    const cached = await recommendationCache.get(userId, cacheField);
    if (cached) return cached;
  }
  const [user, savedItems, pool, negativeInteractions] = await Promise.all([
    User.findById(userId).select("readingStats").lean(),
    LibraryItem.find({ user: userId }).select("canonicalId status book snapshot createdAt").populate({ path: "book", select: LIBRARY_BOOK_FIELDS, options: { lean: true } }).lean(),
    loadCandidatePool(),
    Interaction.find({ user: userId, event: "dismiss", createdAt: { $gte: new Date(Date.now() - 90 * 86400000) } }).select("canonicalId").lean(),
  ]);
  const savedIds = new Set(savedItems.map(item => item.canonicalId));
  const [collaborative, profile] = await Promise.all([
    collaborativeScores(savedItems, userId),
    Promise.resolve(buildProfile(savedItems, user)),
  ]);
  const ownId = String(userId);
  const candidates = [...pool.filter(book => book.userId !== ownId), ...CLASSICS];
  const ranked = rankCandidates({ candidates, savedIds, profile, collaborative, negativeIds: new Set(negativeInteractions.map(item => item.canonicalId)), mode });
  const result = {
    books: diversify(ranked, safeLimit),
    strategy: profile.genres.size ? "hybrid-personalized-diverse" : "quality-trending-exploration",
    profile: { topGenres: [...profile.genres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([genre]) => genre) },
  };
  if (useCache) await recommendationCache.set(userId, cacheField, result);
  return result;
};

module.exports = { getRecommendations, invalidateRecommendations: recommendationCache.invalidate, resetCandidatePool };
