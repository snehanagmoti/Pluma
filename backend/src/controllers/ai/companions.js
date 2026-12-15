// AI endpoints: character chat and story canvas ideas.
// Wired up in routes/ai.js.
const logger = require("../../utils/logger");
const { invoke } = require("../../utils/langchainService");
const { chatWithCharacter } = require("../../agents/continuityAgent");
const { getUserModelConfig, parseAIJson } = require("./shared");

// Chat with Character
const chatWithCharacterEndpoint = async (req, res) => {
  try {
    const { characterName, userMessage, storyContext, chatHistory } = req.body;
    if (!characterName || !userMessage) {
      return res.status(400).json({ message: "characterName and userMessage are required" });
    }
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const response = await chatWithCharacter({
      characterName,
      userMessage,
      storyContext: storyContext || {},
      chatHistory: chatHistory || [],
      userPrefs,
      userApiKeys,
    });
    res.status(200).json({ response, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Chat with character error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

// AI-powered canvas node generation
const generateCanvasNode = async (req, res) => {
  try {
    const { nodeType, context, connectedNodes, genre, storyContext } = req.body;
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const connectedContext = (connectedNodes || [])
      .map((n) => `• ${n.type}: ${n.label} — ${n.data || ""}`)
      .join("\n");

    const prompt = `You are a story architect. Generate a new ${nodeType || "plot point"} node for a visual story canvas.

Genre: ${genre || "fiction"}
${context ? `Context: ${context}` : ""}
${connectedContext ? `Connected nodes:\n${connectedContext}` : ""}

Generate a JSON object for the new node:
{
  "label": "<short title, 3-5 words>",
  "content": "<1-2 sentence description>",
  "type": "${nodeType || "plot"}",
  "connections": "<suggestion of which existing nodes this should connect to>"
}

Output ONLY valid JSON:`;

    let result = await invoke(prompt, { task: "brainstorm", userPrefs, userApiKeys });
    result = result.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    const node = parseAIJson(result);
    res.status(200).json({ node, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Canvas node generation error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

module.exports = {
  chatWithCharacterEndpoint,
  generateCanvasNode,
};
