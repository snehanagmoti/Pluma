// AI endpoints: reviewing and analysing a manuscript.
// Wired up in routes/ai.js.
const logger = require("../../utils/logger");
const { invoke } = require("../../utils/langchainService");
const { generateChapterSummary, extractCharacters, extractLocations } = require("../../utils/storyContextRAG");
const { auditChapter } = require("../../agents/continuityAgent");
const { getUserModelConfig, parseAIJson } = require("./shared");

const analyzeNarrative = async (req, res) => {
  try {
    const { chapters, storyContext, genre } = req.body;
    if (!chapters || chapters.length === 0) {
      return res.status(400).json({ message: "Chapters are required" });
    }
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const chapterSummaries = chapters.map((ch, i) => {
      const plain = (ch.content || "").replace(/<[^>]+>/g, "").substring(0, 800);
      return `Chapter ${i + 1} ("${ch.title}"): ${plain}`;
    }).join("\n\n---\n\n");

    const contextInfo = storyContext
      ? `\nStory tone: ${storyContext.tone || "not specified"}\nCharacters: ${(storyContext.characters || []).map(c => c.name).join(", ") || "not specified"}\n`
      : "";

    const prompt = `Analyze this ${genre || "fiction"} story and provide structured analysis.
${contextInfo}
Story chapters:
${chapterSummaries}

Output ONLY valid JSON:
{
  "overallScore": <1-10>,
  "pacing": {
    "assessment": "<1-2 sentence>",
    "chapterPacing": [{"chapter": 1, "tension": <1-10>, "label": "<Slow Build|Rising|Climax|Falling|Resolution>"}]
  },
  "characterArcs": [{"name": "<name>", "status": "<Developing|Static|Regressing|Resolved>", "note": "<1 sentence>"}],
  "strengths": ["<strength>"],
  "weaknesses": ["<weakness>"],
  "nextChapterSuggestion": "<2-3 sentences>"
}`;

    let result = await invoke(prompt, { task: "summarize", userPrefs, userApiKeys });
    result = result.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    const analysis = parseAIJson(result);
    res.status(200).json({ analysis, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Analyze narrative error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

const summarizeChapter = async (req, res) => {
  try {
    const { chapterTitle, chapterContent } = req.body;
    if (!chapterContent) return res.status(400).json({ message: "Chapter content required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const callAIWrapped = (prompt) => invoke(prompt, { task: "summarize", userPrefs, userApiKeys });
    const summary = await generateChapterSummary(callAIWrapped, chapterTitle || "Untitled", chapterContent);
    res.status(200).json({ summary, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Summarize chapter error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

const extractStoryCharacters = async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ message: "Text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const callAIWrapped = (prompt) => invoke(prompt, { task: "summarize", userPrefs, userApiKeys });
    const characters = await extractCharacters(callAIWrapped, text);
    res.status(200).json({ characters, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Extract characters error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

// Continuity Audit Agent
const auditChapterEndpoint = async (req, res) => {
  try {
    const { storyContext, chapters, chapterIdx, genre } = req.body;
    if (!chapters || chapters.length === 0) {
      return res.status(400).json({ message: "Chapters are required" });
    }
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const result = await auditChapter({
      storyContext: storyContext || {},
      chapters,
      chapterIdx: chapterIdx || 0,
      genre: genre || "fiction",
      userPrefs,
      userApiKeys,
    });
    res.status(200).json({ audit: result, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Audit chapter error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

// Extract Locations
const extractStoryLocations = async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ message: "Text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const callAIWrapped = (prompt) => invoke(prompt, { task: "summarize", userPrefs, userApiKeys });
    const locations = await extractLocations(callAIWrapped, text);
    res.status(200).json({ locations, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Extract locations error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

// Subjective feedback from distinct simulated reader personas.
const betaReadChapter = async (req, res) => {
  try {
    const { text, genre, storyContext } = req.body;
    if (!text?.trim()) return res.status(400).json({ message: "Chapter text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);
    const characterNames = (storyContext?.characters || []).map(c => c.name).join(", ");
    const prompt = `Simulate three sharply different beta readers reviewing this ${genre || "fiction"} chapter.
Known characters: ${characterNames || "not specified"}

Chapter:
${text.replace(/<[^>]+>/g, "").slice(0, 6000)}

Output ONLY valid JSON:
{"readers":[
 {"persona":"The Action Junkie","verdict":"...","score":7,"loved":["..."],"concerns":["..."],"suggestion":"..."},
 {"persona":"The Romantic","verdict":"...","score":7,"loved":["..."],"concerns":["..."],"suggestion":"..."},
 {"persona":"The Nitpicker","verdict":"...","score":7,"loved":["..."],"concerns":["..."],"suggestion":"..."}
]}`;
    const result = await invoke(prompt, { task: "audit", userPrefs, userApiKeys });
    res.status(200).json({ ...parseAIJson(result), source: "langchain" });
  } catch (error) {
    logger.error({ err: error }, "Beta reader error");
    res.status(500).json({ message: "Beta readers are temporarily unavailable" });
  }
};

// Track trust, affection, and tension between named characters.
const analyzeRelationships = async (req, res) => {
  try {
    const { chapters = [], storyContext = {} } = req.body;
    if ((storyContext.characters || []).length < 2) {
      return res.status(400).json({ message: "Add at least two Story Bible characters" });
    }
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);
    const content = chapters.map(ch => `${ch.title}: ${(ch.content || "").replace(/<[^>]+>/g, "").slice(0, 1800)}`).join("\n\n").slice(0, 7000);
    const characterContext = storyContext.characters.map(c => `${c.name}: ${c.description || ""}; traits: ${(c.traits || []).join(", ")}`).join("\n");
    const prompt = `Analyze the evolving relationships between these characters based only on the supplied story evidence.

Characters:
${characterContext}

Story:
${content}

Output ONLY valid JSON:
{"characters":["Name 1","Name 2"],"relationships":[{"source":"Name 1","target":"Name 2","label":"allies","trust":7,"affection":5,"tension":3,"evidence":"brief evidence"}]}
Use 0-10 integers. Include every meaningful pair, but never invent a character.`;
    const result = await invoke(prompt, { task: "audit", userPrefs, userApiKeys });
    res.status(200).json({ ...parseAIJson(result), source: "langchain" });
  } catch (error) {
    logger.error({ err: error }, "Relationship analysis error");
    res.status(500).json({ message: "Failed to map relationships" });
  }
};

// Select an ambient focus soundscape and visual treatment for the scene.
const detectSoundscape = async (req, res) => {
  try {
    const { text, tone } = req.body;
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);
    const prompt = `Classify the ideal unobtrusive writing soundscape for this scene.
Tone: ${tone || "unspecified"}
Scene: ${(text || "").replace(/<[^>]+>/g, "").slice(-2200)}

Choose soundscape from: rain, forest, fireplace, ocean, city, space, silence.
Choose palette from: midnight, ember, moss, ocean, violet, paper.
Output ONLY valid JSON: {"soundscape":"rain","palette":"midnight","mood":"three-word mood","reason":"one concise sentence"}`;
    const result = await invoke(prompt, { task: "summarize", userPrefs, userApiKeys });
    res.status(200).json({ ...parseAIJson(result), source: "langchain" });
  } catch (error) {
    res.status(200).json({ soundscape: "rain", palette: "midnight", mood: "quiet creative focus", reason: "A neutral focus atmosphere was selected." });
  }
};

// Detect "telling" sentences and propose concrete sensory rewrites.
const showDontTell = async (req, res) => {
  try {
    const { text, genre } = req.body;
    if (!text?.trim()) return res.status(400).json({ message: "Chapter text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);
    const prompt = `Act as a surgical prose editor for ${genre || "fiction"}. Find up to 6 sentences that tell emotion, atmosphere, or character state instead of dramatizing it.

Text:
${text.replace(/<[^>]+>/g, "").slice(0, 6000)}

Output ONLY valid JSON:
{"findings":[{"original":"exact sentence from text","reason":"why it tells","rewrites":["creative rewrite one","creative rewrite two","creative rewrite three"]}]}
Return an empty findings array if the prose already shows effectively.`;
    const result = await invoke(prompt, { task: "edit", userPrefs, userApiKeys });
    res.status(200).json({ ...parseAIJson(result), source: "langchain" });
  } catch (error) {
    logger.error({ err: error }, "Show-dont-tell error");
    res.status(500).json({ message: "Failed to analyze prose" });
  }
};

module.exports = {
  analyzeNarrative,
  summarizeChapter,
  extractStoryCharacters,
  auditChapterEndpoint,
  extractStoryLocations,
  betaReadChapter,
  analyzeRelationships,
  detectSoundscape,
  showDontTell,
};
