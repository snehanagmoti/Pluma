// Stage 2 of the recommender: score every candidate with interpretable
// features, then rerank for diversity. Feature values are all in [0, 1].
const TRENDING_WEIGHTS = { content: 0.12, collaborative: 0.12, followed: 0, quality: 0.2, popularity: 0.44, freshness: 0.12, novelty: 0, exploration: 0 };

const clamp01 = value => Math.min(1, Math.max(0, Number(value) || 0));
const normalizeWords = values => (values || []).map(value => String(value).trim().toLowerCase()).filter(Boolean);
const genreSet = book => book._genreSet || (book._genreSet = new Set(normalizeWords(book.genres)));

// Reader taste profile: genres and authors weighted by how much the reader
// liked each shelved book (affinity), normalised to [0, 1].
const buildProfile = (libraryItems, affinities, user) => {
  const genres = new Map();
  const authors = new Map();
  const add = (map, key, weight) => map.set(key, (map.get(key) || 0) + weight);
  for (const item of libraryItems) {
    const weight = affinities.get(item.canonicalId) || 0;
    if (weight <= 0) continue;
    const book = item.book || item.snapshot || {};
    normalizeWords(book.genres).forEach(genre => add(genres, genre, weight));
    if (book.authorName) add(authors, book.authorName.toLowerCase(), weight);
  }
  const maxGenre = Math.max(1, ...genres.values());
  for (const genre of normalizeWords(user?.readingStats?.favoriteGenres)) add(genres, genre, maxGenre * 0.6);
  const normalise = map => {
    const max = Math.max(1e-9, ...map.values());
    return new Map([...map].map(([key, value]) => [key, value / max]));
  };
  return { genres: normalise(genres), authors: normalise(authors) };
};

const similarity = (left, right) => {
  const a = genreSet(left);
  const b = genreSet(right);
  let intersection = 0;
  for (const value of a) if (b.has(value)) intersection += 1;
  const union = a.size + b.size - intersection;
  const genreSimilarity = union ? intersection / union : 0;
  const sameAuthor = left.authorName && right.authorName && left.authorName.toLowerCase() === right.authorName.toLowerCase() ? 1 : 0;
  return 0.8 * genreSimilarity + 0.2 * sameAuthor;
};

// Scores every candidate, then explains only the ones that can still reach
// the shelf (`keep`): building reasons and signal maps for thousands of
// candidates was the costliest part of a feed request under load.
const rankCandidates = ({ candidates, excluded, profile, neighbors, followedAuthors, titles, weights, mode, keep = Infinity }) => {
  const activeWeights = Object.entries(mode === "trending" ? TRENDING_WEIGHTS : weights);
  const pool = candidates.filter(book => !excluded.has(book.canonicalId));
  const popularityValues = pool.map(book => Math.log1p((book.views || 0) + (book.addedByCount || 0) * 4 + (book.likesCount || 0) * 3 + (book.ratingCount || book.ratingsCount || 0)));
  let maxPopularity = 1;
  for (const value of popularityValues) if (value > maxPopularity) maxPopularity = value;
  const now = Date.now();
  const hasProfile = profile.genres.size > 0;

  const scored = new Array(pool.length);
  for (let index = 0; index < pool.length; index += 1) {
    const book = pool[index];
    const genres = genreSet(book);
    let genreAffinity = 0;
    let unexplored = false;
    for (const genre of genres) {
      const affinity = profile.genres.get(genre);
      if (affinity === undefined) unexplored = true;
      else if (affinity > genreAffinity) genreAffinity = affinity;
    }
    const authorAffinity = profile.authors.get(String(book.authorName || "").toLowerCase()) || 0;
    const neighbor = neighbors.get(book.canonicalId);
    const count = Math.max(0, Number(book.ratingCount ?? book.ratingsCount) || 0);
    const popularity = popularityValues[index] / maxPopularity;
    const features = {
      content: clamp01(0.78 * genreAffinity + 0.22 * authorAffinity),
      collaborative: neighbor?.score || 0,
      followed: followedAuthors.has(String(book.userId)) ? 1 : 0,
      popularity,
      quality: clamp01((count / (count + 25)) * clamp01((Number(book.rating) || 0) / 5) + (25 / (count + 25)) * 0.72),
      freshness: book.isExternal ? 0.2 : Math.exp(-Math.max(0, (now - new Date(book.createdAt || 0).getTime()) / 86400000) / 240),
      novelty: 1 - popularity,
      exploration: !hasProfile ? 0.8 : unexplored ? 0.75 : 0.25,
    };
    let score = 0;
    for (const [key, weight] of activeWeights) score += (features[key] || 0) * weight;
    scored[index] = { book, features, genreAffinity, neighbor, score };
  }
  scored.sort((a, b) => b.score - a.score);

  return scored.slice(0, keep).map(({ book, features, genreAffinity, neighbor, score }) => {
    const genres = [...genreSet(book)];
    const reasons = [];
    if (features.followed) reasons.push("New from an author you follow");
    if (neighbor?.score > 0.25 && titles.get(neighbor.because)) reasons.push(`Because you liked ${titles.get(neighbor.because)}`);
    else if (neighbor?.score > 0.25) reasons.push("Loved by readers with similar libraries");
    if (genreAffinity > 0.45 && genres.length) reasons.push(`Matches your interest in ${genres.find(genre => profile.genres.has(genre)) || genres[0]}`);
    if (book.sources?.has("rising") && features.popularity > 0.4) reasons.push("Rising this month");
    if (features.quality > 0.7) reasons.push("Strong reader quality signals");
    if (features.popularity > 0.65) reasons.push("Trending with the Pluma community");
    if (!reasons.length) reasons.push(hasProfile ? "A fresh pick to broaden your shelf" : "A highly regarded place to start");

    const { sources, ...card } = book;
    return {
      ...card,
      recommendation: {
        score: Number(score.toFixed(4)),
        reasons: reasons.slice(0, 2),
        sources: [...(sources || [])],
        signals: Object.fromEntries(Object.entries(features).map(([key, value]) => [key, Number(value.toFixed(3))])),
      },
    };
  });
};

// Greedy maximal-marginal-relevance: trade a little relevance for variety so
// the shelf isn't one author or one genre. Redundancy is updated
// incrementally: O(pool x limit).
const diversify = (ranked, limit, lambda = 0.12) => {
  const remaining = ranked.slice(0, Math.max(80, limit * 4));
  const redundancy = new Float64Array(remaining.length);
  const taken = new Uint8Array(remaining.length);
  const selected = [];
  while (selected.length < limit && selected.length < remaining.length) {
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      if (taken[i]) continue;
      const score = (1 - lambda) * remaining[i].recommendation.score - lambda * redundancy[i];
      if (score > bestScore) { bestScore = score; best = i; }
    }
    taken[best] = 1;
    selected.push(remaining[best]);
    for (let i = 0; i < remaining.length; i += 1) {
      if (!taken[i]) redundancy[i] = Math.max(redundancy[i], similarity(remaining[i], remaining[best]));
    }
  }
  return selected.map(({ _genreSet, ...book }) => book);
};

module.exports = { buildProfile, rankCandidates, diversify, similarity };
