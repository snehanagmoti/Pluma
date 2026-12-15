// Helpers shared by the AI endpoint modules.
const User = require("../../models/User");
const { decryptKeyMap } = require("../../utils/secretVault");

const getUserModelConfig = async (userId) => {
  if (!userId) return { userPrefs: {}, userApiKeys: {} };
  try {
    const user = await User.findById(userId).select("preferredModels +apiKeys.openai +apiKeys.anthropic +apiKeys.gemini").lean();
    if (!user) return { userPrefs: {}, userApiKeys: {} };
    return {
      userPrefs: user.preferredModels || {},
      userApiKeys: decryptKeyMap(user.apiKeys || {}),
    };
  } catch {
    return { userPrefs: {}, userApiKeys: {} };
  }
};

const parseAIJson = result => {
  const cleaned = String(result || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const objectStart = cleaned.indexOf("{");
  const arrayStart = cleaned.indexOf("[");
  const start = objectStart < 0 ? arrayStart : arrayStart < 0 ? objectStart : Math.min(objectStart, arrayStart);
  if (start < 0) throw new Error("AI response did not contain JSON");
  const open = cleaned[start];
  const end = cleaned.lastIndexOf(open === "[" ? "]" : "}");
  if (end < start) throw new Error("AI response contained incomplete JSON");
  return JSON.parse(cleaned.slice(start, end + 1));
};

module.exports = { getUserModelConfig, parseAIJson };
