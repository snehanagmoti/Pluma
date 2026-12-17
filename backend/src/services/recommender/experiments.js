// Deterministic A/B bucketing for recommender changes. A reader always lands
// in the same variant of an experiment (hash of experiment name + user id),
// the variant is returned with every list, and the client logs impressions
// and opens tagged with it, so `npm run rec:report` can compare click-through
// per variant before a change is rolled out to everyone.
const crypto = require("crypto");

// Change `name` to start a fresh experiment; set treatment share with
// REC_TREATMENT_PERCENT (0 disables the treatment).
const EXPERIMENT = {
  name: "neighbors-v1",
  treatmentPercent: Math.min(100, Math.max(0, Number(process.env.REC_TREATMENT_PERCENT ?? 50))),
  variants: {
    // control: the item-item model still proposes candidates, but ranks with
    // the previous weights (no neighbour or followed-author features).
    control: { collaborative: 0.23, followed: 0, content: 0.3, quality: 0.14, popularity: 0.09, freshness: 0.08, novelty: 0.08, exploration: 0.08 },
    treatment: { collaborative: 0.32, followed: 0.08, content: 0.24, quality: 0.12, popularity: 0.07, freshness: 0.07, novelty: 0.05, exploration: 0.05 },
  },
};

const bucket = (userId, name = EXPERIMENT.name) => {
  const hash = crypto.createHash("sha1").update(`${name}:${userId}`).digest();
  return hash.readUInt32BE(0) % 100;
};

const variantFor = userId => (bucket(userId) < EXPERIMENT.treatmentPercent ? "treatment" : "control");
const weightsFor = variant => EXPERIMENT.variants[variant] || EXPERIMENT.variants.control;

module.exports = { EXPERIMENT, bucket, variantFor, weightsFor };
