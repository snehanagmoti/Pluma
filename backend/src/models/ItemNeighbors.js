const mongoose = require("mongoose");

// Precomputed item-item similarity ("readers who shelved this also shelved").
// One document per book, keyed by canonical id, holding its strongest
// neighbours. Rebuilt by the recs.trainNeighbors job (see
// services/recommender/itemSimilarity.js); read on the recommendation hot
// path with a single _id lookup per seed book.
const ItemNeighborsSchema = new mongoose.Schema({
  _id: { type: String },
  savers: { type: Number, default: 0 },
  neighbors: [{
    _id: false,
    id: { type: String, required: true },
    score: { type: Number, required: true },
  }],
  trainedAt: { type: Date, default: Date.now, index: true },
}, { versionKey: false });

module.exports = mongoose.model("ItemNeighbors", ItemNeighborsSchema);
