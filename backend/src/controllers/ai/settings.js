// AI endpoints: per-user model and API key settings (BYOK).
// Wired up in routes/ai.js.
const logger = require("../../utils/logger");
const { invoke, PROVIDER_CONFIG } = require("../../utils/langchainService");
const User = require("../../models/User");
const { encryptSecret, decryptSecret } = require("../../utils/secretVault");
const { getUserModelConfig } = require("./shared");

// Save/Update AI Settings
const updateAiSettings = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const { apiKeys, preferredModels, aiPreferences } = req.body;
    const update = {};
    const providers = Object.keys(PROVIDER_CONFIG);

    if (apiKeys && typeof apiKeys === "object") {
      for (const provider of providers) {
        if (!Object.prototype.hasOwnProperty.call(apiKeys, provider)) continue;
        const value = String(apiKeys[provider] || "").trim();
        if (value.startsWith("****")) continue;
        update[`apiKeys.${provider}`] = value ? encryptSecret(value.slice(0, 500)) : "";
      }
    }
    if (preferredModels && typeof preferredModels === "object") {
      const safeModels = {};
      for (const task of ["draft", "edit", "brainstorm", "summarize"]) {
        const provider = preferredModels[`${task}Provider`];
        const model = String(preferredModels[`${task}Model`] || "").trim();
        if (providers.includes(provider)) {
          safeModels[`${task}Provider`] = provider;
          safeModels[`${task}Model`] = model.slice(0, 100);
        }
      }
      update.preferredModels = safeModels;
    }
    if (aiPreferences && typeof aiPreferences === "object") {
      update.aiPreferences = {
        defaultTone: String(aiPreferences.defaultTone || "").slice(0, 200),
        styleGuide: String(aiPreferences.styleGuide || "").slice(0, 3000),
        autoFleshOut: Boolean(aiPreferences.autoFleshOut),
      };
    }

    await User.findByIdAndUpdate(userId, { $set: update }, { runValidators: true });
    res.status(200).json({ message: "AI settings updated successfully" });
  } catch (err) {
    logger.error({ err }, "Update AI settings error");
    res.status(500).json({ message: "Failed to update settings" });
  }
};

// Get AI Settings
const getAiSettings = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const user = await User.findById(userId)
      .select("+apiKeys.openai +apiKeys.anthropic +apiKeys.gemini preferredModels aiPreferences")
      .lean();

    if (!user) return res.status(404).json({ message: "User not found" });

    // Mask API keys for security (show only last 4 chars)
    const maskedKeys = {};
    if (user.apiKeys) {
      for (const [provider, key] of Object.entries(user.apiKeys)) {
        let plain = "";
        try { plain = decryptSecret(key); } catch (error) { plain = ""; }
        maskedKeys[provider] = plain ? `****${plain.slice(-4)}` : "";
      }
    }

    res.status(200).json({
      apiKeys: maskedKeys,
      preferredModels: user.preferredModels || {},
      aiPreferences: user.aiPreferences || {},
    });
  } catch (err) {
    logger.error({ err }, "Get AI settings error");
    res.status(500).json({ message: "Failed to fetch settings" });
  }
};

const testAiSettings = async (req, res) => {
  try {
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user.id);
    const task = ["draft", "edit", "brainstorm", "summarize"].includes(req.body.task) ? req.body.task : "draft";
    const provider = userPrefs[`${task}Provider`] || "gemini";
    const model = userPrefs[`${task}Model`] || PROVIDER_CONFIG[provider]?.defaultModel;
    const result = await invoke("Reply with exactly: PLUMA_READY", { task, userPrefs, userApiKeys });
    res.status(200).json({ ready: /PLUMA_READY/i.test(result), provider, model: model || PROVIDER_CONFIG[provider]?.defaultModel });
  } catch (error) {
    res.status(422).json({ ready: false, message: error.message.includes("key") ? "The selected provider needs a valid API key." : "The selected AI model could not be reached." });
  }
};

module.exports = {
  updateAiSettings,
  getAiSettings,
  testAiSettings,
};
