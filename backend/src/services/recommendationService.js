// Recommendations: a two-stage recommender.
//
//   1. signals      every logged event becomes one decayed affinity per book
//   2. candidates   popular, rising, item-item neighbours, followed authors,
//                   classics (services/recommender/candidates.js)
//   3. ranking      interpretable features + per-variant weights, then MMR
//                   diversity (services/recommender/ranker.js)
//
// The item-item model is trained offline by the recs.trainNeighbors job, so
// the request path is a handful of indexed lookups plus in-memory ranking.
const crypto = require("crypto");
const User = require("../models/User");
const LibraryItem = require("../models/LibraryItem");
const Interaction = require("../models/Interaction");
const recommendationCache = require("./recommendationCache");
const { buildAffinities, loadInteractions, DISLIKE_THRESHOLD } = require("./recommender/signals");
const { gatherCandidates, resetSharedPools } = require("./recommender/candidates");
const { buildProfile, rankCandidates, diversify } = require("./recommender/ranker");
const { variantFor, weightsFor, EXPERIMENT } = require("./recommender/experiments");

const LIBRARY_BOOK_FIELDS = "title authorName genres cover rating ratingCount";
const MAX_LIBRARY_ITEMS = 1000;

const loadReaderState = async userId => {
  const [user, libraryItems, interactions] = await Promise.all([
    User.findById(userId).select({ readingStats: 1, followings: { $slice: -500 } }).lean(),
    LibraryItem.find({ user: userId })
      .sort({ createdAt: -1 })
      .limit(MAX_LIBRARY_ITEMS)
      .select("canonicalId status rating book snapshot createdAt updatedAt")
      .populate({ path: "book", select: LIBRARY_BOOK_FIELDS, options: { lean: true } })
      .lean(),
    loadInteractions(Interaction, userId),
  ]);
  return { userId, user, libraryItems, interactions };
};

// Pure given the reader's state (plus shared candidate pools), so offline
// evaluation can replay it on a held-out history.
const recommendFor = async ({ userId, user, libraryItems, interactions }, { limit, mode, variant, neighborLookup }) => {
  const affinities = buildAffinities({ libraryItems, interactions });
  const { candidates, neighbors, followedAuthors } = await gatherCandidates({ affinities, followings: user?.followings || [], userId, neighborLookup });

  // Already shelved, or disliked (dismissed / unsaved recently): never shown.
  const excluded = new Set(libraryItems.map(item => item.canonicalId));
  for (const [id, value] of affinities) if (value <= DISLIKE_THRESHOLD) excluded.add(id);

  const titles = new Map(libraryItems.map(item => [item.canonicalId, (item.book || item.snapshot || {}).title]).filter(([, title]) => title));
  const profile = buildProfile(libraryItems, affinities, user);
  const ranked = rankCandidates({ candidates, excluded, profile, neighbors, followedAuthors, titles, weights: weightsFor(variant), mode });
  return {
    books: diversify(ranked, limit),
    strategy: profile.genres.size || neighbors.size ? "two-stage-personalized" : "quality-trending-exploration",
    profile: { topGenres: [...profile.genres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([genre]) => genre) },
  };
};

const getRecommendations = async (userId, { limit = 24, mode = "personalized", useCache = true } = {}) => {
  const safeLimit = Math.min(48, Math.max(1, Number(limit) || 24));
  const variant = mode === "trending" ? "trending" : variantFor(String(userId));
  const cacheField = `${mode}:${variant}:${safeLimit}`;
  let result = useCache ? await recommendationCache.get(userId, cacheField) : null;
  if (!result) {
    result = await recommendFor(await loadReaderState(userId), { limit: safeLimit, mode, variant });
    if (useCache) await recommendationCache.set(userId, cacheField, result);
  }
  // Every served list gets its own id, so impressions and opens can be joined
  // back to exactly what the reader was shown.
  return { ...result, requestId: crypto.randomUUID(), experiment: EXPERIMENT.name, variant };
};

module.exports = {
  getRecommendations,
  recommendFor,
  invalidateRecommendations: recommendationCache.invalidate,
  resetCandidatePool: resetSharedPools,
};
