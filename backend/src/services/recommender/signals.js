// Implicit feedback: one affinity score per (reader, book) built from every
// signal we log, so the recommender learns from opens, reads, likes and
// dismissals, not only from saves.
//
//   open < view (more with dwell) < like < save < reading < finished,
//   adjusted by the reader's own rating, minus unsave and dismiss,
//   and every event decays with a half-life so recent taste wins.

const EVENT_WEIGHTS = {
  impression: 0,
  open: 0.5,
  view: 1,
  like: 2,
  unlike: -1.5,
  save: 2,
  unsave: -3,
  complete: 4,
  rate: 0,
  dismiss: -5,
};
const STATUS_WEIGHTS = { saved: 3, reading: 4, finished: 5 };
const HALF_LIFE_DAYS = Number(process.env.REC_HALF_LIFE_DAYS) || 60;
const DAY_MS = 86400000;

// Ignore events older than this; their weight has decayed below ~6%.
const SIGNAL_WINDOW_DAYS = HALF_LIFE_DAYS * 4;
const MAX_EVENTS = Number(process.env.REC_MAX_EVENTS) || 500;

const decay = (date, now = Date.now()) => {
  const ageDays = Math.max(0, (now - new Date(date || now).getTime()) / DAY_MS);
  return 0.5 ** (ageDays / HALF_LIFE_DAYS);
};

const eventWeight = event => {
  const base = EVENT_WEIGHTS[event.event] ?? 0;
  if (event.event === "view" && event.dwellSeconds) return base + Math.min(2, event.dwellSeconds / 120);
  if (event.event === "rate") return ((Number(event.value) || 3) - 3) * 1.5;
  return base;
};

// Library rows are the reader's own shelf. Their weight decays from the last
// time the row changed (status or rating), with a floor so an old favourite
// still counts.
const libraryWeight = (item, now) => {
  const base = STATUS_WEIGHTS[item.status] ?? STATUS_WEIGHTS.saved;
  const rating = item.rating ? (item.rating - 3) * 1.5 : 0;
  return (base + rating) * Math.max(0.35, decay(item.updatedAt || item.createdAt, now));
};

// Returns Map(canonicalId -> affinity). Positive means the reader likes it;
// at or below DISLIKE_THRESHOLD means keep it out of their recommendations.
const DISLIKE_THRESHOLD = -2;
const buildAffinities = ({ libraryItems = [], interactions = [] }, now = Date.now()) => {
  const scores = new Map();
  const add = (id, value) => scores.set(id, (scores.get(id) || 0) + value);
  for (const item of libraryItems) add(item.canonicalId, libraryWeight(item, now));
  for (const event of interactions) {
    const weight = eventWeight(event);
    if (weight) add(event.canonicalId, weight * decay(event.createdAt, now));
  }
  return scores;
};

const loadInteractions = (Interaction, userId, now = Date.now()) => Interaction.find({
  user: userId,
  createdAt: { $gte: new Date(now - SIGNAL_WINDOW_DAYS * DAY_MS) },
  event: { $ne: "impression" },
})
  .sort({ createdAt: -1 })
  .limit(MAX_EVENTS)
  .select({ canonicalId: 1, event: 1, value: 1, dwellSeconds: 1, createdAt: 1, _id: 0 })
  .lean();

module.exports = { buildAffinities, loadInteractions, decay, eventWeight, DISLIKE_THRESHOLD, EVENT_WEIGHTS, HALF_LIFE_DAYS };
