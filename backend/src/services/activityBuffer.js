// Batches high-frequency, low-value writes: book view counters and
// implicit-feedback interactions.
//
// Every book page view used to run `$inc: { views: 1 }` on the Book document
// plus an Interaction insert. A popular book then becomes a hot document with
// thousands of single-field updates per second. Here views are summed in
// memory and flushed every few seconds as one bulkWrite, and interactions are
// inserted in batches. A crash can lose at most one flush interval of view
// counts, which is an acceptable trade for analytics-grade counters.
const logger = require("../utils/logger");

const FLUSH_MS = Number(process.env.ACTIVITY_FLUSH_MS ?? 3000);
const MAX_PENDING_INTERACTIONS = Number(process.env.ACTIVITY_MAX_PENDING || 5000);

let views = new Map(); // bookId -> count
let interactions = [];
let timer = null;
let flushing = null;

// Write-through when no flush loop is running (tests, scripts) so behaviour
// is identical, just unbatched.
const batching = () => Boolean(timer);

const flush = async () => {
  if (flushing) return flushing;
  const viewBatch = views;
  const interactionBatch = interactions;
  views = new Map();
  interactions = [];
  if (!viewBatch.size && !interactionBatch.length) return undefined;
  flushing = (async () => {
    const Book = require("../models/Book");
    const Interaction = require("../models/Interaction");
    const results = await Promise.allSettled([
      viewBatch.size
        ? Book.bulkWrite([...viewBatch].map(([id, count]) => ({ updateOne: { filter: { _id: id }, update: { $inc: { views: count } } } })), { ordered: false })
        : null,
      interactionBatch.length ? Interaction.insertMany(interactionBatch, { ordered: false }) : null,
    ]);
    for (const result of results) if (result.status === "rejected") logger.warn({ err: result.reason?.message }, "Activity flush failed; batch dropped");
  })().finally(() => { flushing = null; });
  return flushing;
};

const recordView = bookId => {
  const id = String(bookId);
  if (!batching()) {
    const Book = require("../models/Book");
    Book.updateOne({ _id: id }, { $inc: { views: 1 } }).exec().catch(() => undefined);
    return;
  }
  views.set(id, (views.get(id) || 0) + 1);
};

const recordInteraction = doc => {
  if (!batching()) {
    const Interaction = require("../models/Interaction");
    Interaction.create(doc).catch(() => undefined);
    return;
  }
  // Bounded memory: under a write outage, drop the oldest rather than grow.
  if (interactions.length >= MAX_PENDING_INTERACTIONS) interactions.shift();
  interactions.push({ ...doc, createdAt: new Date(), updatedAt: new Date() });
  if (interactions.length >= 1000) flush();
};

// Many interactions at once (e.g. a page of recommendation impressions).
// Without the flush loop this writes immediately and returns the promise.
const recordInteractions = docs => {
  if (!docs.length) return undefined;
  if (!batching()) {
    const Interaction = require("../models/Interaction");
    return Interaction.insertMany(docs, { ordered: false }).catch(() => undefined);
  }
  for (const doc of docs) recordInteraction(doc);
  return undefined;
};

const start = () => {
  if (timer || FLUSH_MS <= 0) return;
  timer = setInterval(() => { flush(); }, FLUSH_MS);
  timer.unref();
};

const stop = async () => {
  if (timer) clearInterval(timer);
  timer = null;
  await flush();
};

const pending = () => ({ views: views.size, interactions: interactions.length });

module.exports = { recordView, recordInteraction, recordInteractions, flush, start, stop, pending };
