const logger = require("../utils/logger");
const Interaction = require("../models/Interaction");
const User = require("../models/User");
const activity = require("../services/activityBuffer");
const { getRecommendations, invalidateRecommendations } = require("../services/recommendationService");
const { isBusy } = require("../middleware/loadShedder");

const recommendations = async (req, res) => {
  try {
    const mode = req.query.mode === "trending" ? "trending" : "personalized";
    // Brownout: when the server is close to saturation, readers without a
    // cached personal list get the shared trending list (cheap) instead of a
    // fresh ranking (CPU-heavy). Cached personal lists are still served.
    const result = await getRecommendations(req.user.id, { mode, limit: req.query.limit, degraded: mode === "personalized" && isBusy() });
    // No browser caching: the server caches the list, and every response
    // needs a fresh requestId and must reflect just-saved preferences.
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(result);
  } catch (error) {
    logger.error({ err: error }, "Recommendation error");
    res.status(500).json({ message: "Could not build recommendations" });
  }
};

const feedback = async (req, res) => {
  const canonicalId = String(req.body.canonicalId || "").slice(0, 100);
  const event = String(req.body.event || "");
  if (!CANONICAL_ID.test(canonicalId)) return res.status(400).json({ message: "Invalid recommendation item" });
  if (!["impression", "open", "dismiss", "view"].includes(event)) return res.status(400).json({ message: "Invalid feedback event" });
  await Interaction.create({ user: req.user.id, canonicalId, event, context: String(req.body.context || "feed").slice(0, 100), dwellSeconds: Math.min(86400, Math.max(0, Number(req.body.dwellSeconds) || 0)) });
  if (event === "dismiss") await invalidateRecommendations(req.user.id);
  res.status(202).json({ accepted: true });
};

// Logs which recommendations a reader was shown, as one batch per list.
// Context "rec:<variant>:<position>" lets offline reports compute
// click-through per experiment variant and per slot.
const CANONICAL_ID = /^(pluma:[a-f\d]{24}|ol:OL\d+W)$/i;
const impressions = async (req, res) => {
  const variant = String(req.body.variant || "");
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 48) : [];
  if (!/^(control|treatment|trending)$/.test(variant)) return res.status(400).json({ message: "Invalid variant" });
  if (!items.length || !items.every(id => typeof id === "string" && CANONICAL_ID.test(id))) return res.status(400).json({ message: "Invalid recommendation items" });
  await activity.recordInteractions(items.map((canonicalId, position) => ({
    user: req.user.id, canonicalId, event: "impression", context: `rec:${variant}:${position}`,
  })));
  res.status(202).json({ accepted: items.length });
};

// Cold start: a new reader picks a few genres they enjoy. These seed the
// taste profile until their own reading takes over.
const MAX_GENRES = 10;
const setPreferences = async (req, res) => {
  const raw = Array.isArray(req.body.genres) ? req.body.genres : null;
  if (!raw || raw.length > MAX_GENRES) return res.status(400).json({ message: `Pick up to ${MAX_GENRES} genres` });
  const genres = [...new Set(raw.map(genre => String(genre).trim().toLowerCase()).filter(genre => genre && genre.length <= 40))];
  await User.updateOne({ _id: req.user.id }, { $set: { "readingStats.favoriteGenres": genres } });
  await invalidateRecommendations(req.user.id);
  res.status(200).json({ genres });
};

module.exports = { recommendations, feedback, impressions, setPreferences };
