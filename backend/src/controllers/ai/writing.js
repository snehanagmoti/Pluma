// AI endpoints: drafting and rewriting prose.
// Wired up in routes/ai.js.
const logger = require("../../utils/logger");
const { invoke, chainInvoke } = require("../../utils/langchainService");
const { buildRAGContext } = require("../../utils/storyContextRAG");
const { getUserModelConfig, parseAIJson } = require("./shared");

const writeAssist = async (req, res) => {
  try {
    const { text, action, genre, tone, storyContext, chapters, currentChapterIdx } = req.body;
    if (!text) return res.status(400).json({ message: "Text is required" });

    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const ragContext = buildRAGContext({
      storyContext: storyContext || {},
      chapters: chapters || [],
      currentChapterIdx: currentChapterIdx || 0,
      genre: genre || "fiction",
    });

    const ragBlock = ragContext ? `\n\n${ragContext}\n\n` : "";
    const t = tone ? `Tone: ${tone}.` : "";

    const prompts = {
      continue: `You are a creative writing assistant. ${ragBlock}Continue the following ${genre || "fiction"} story naturally. ${t} Write 2-3 paragraphs. Maintain consistency with the story context above. Only output the continuation:\n\n${text}`,
      improve: `You are an expert editor. ${ragBlock}Improve the following text. ${t} Make it more vivid and engaging. Only output the improved version:\n\n${text}`,
      grammar: `Fix all grammar and punctuation errors in the following text. Maintain original meaning. Only output corrected text:\n\n${text}`,
      summarize: `Summarize the following text concisely:\n\n${text}`,
      dialogue: `Extract the context from the following text and write a compelling dialogue exchange between the characters involved. ${ragBlock}${t} Only output the dialogue:\n\n${text}`,
      "describe-scene": `Take the following text and dramatically enhance the sensory descriptions of the setting/scene. ${ragBlock}${t} Only output the descriptive text:\n\n${text}`,
      "plot-twist": `Based on the following text, write a sudden, shocking plot twist that turns the story on its head. ${ragBlock}${t} Only output the twist:\n\n${text}`,
      "character-develop": `Analyze the character(s) in the following text and write a short paragraph revealing a deep, hidden motivation or flaw. ${ragBlock}${t} Only output the paragraph:\n\n${text}`,
    };

    const prompt = prompts[action] || prompts.improve;
    const result = await invoke(prompt, { task: "draft", userPrefs, userApiKeys });
    res.status(200).json({ result, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "AI write-assist error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

const brainstorm = async (req, res) => {
  try {
    const { genre, context } = req.body;
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const prompt = `You are a master storyteller. Brainstorm 3 highly creative and unique plot ideas for a ${genre || "fiction"} story. Context/Theme: ${context || "open world"}. Format as a bulleted list.`;
    const result = await invoke(prompt, { task: "brainstorm", userPrefs, userApiKeys });
    res.status(200).json({ result, source: "langchain" });
  } catch (err) {
    res.status(500).json({ message: "AI service error" });
  }
};

const outline = async (req, res) => {
  try {
    const { text, genre } = req.body;
    if (!text) return res.status(400).json({ message: "Premise required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const prompt = `Create a chapter-by-chapter outline (5 chapters) for a ${genre || "fiction"} book based on this premise:\n\n${text}\n\nInclude a brief 1-sentence summary for each chapter.`;
    const result = await invoke(prompt, { task: "brainstorm", userPrefs, userApiKeys });
    res.status(200).json({ result, source: "langchain" });
  } catch (err) {
    res.status(500).json({ message: "AI service error" });
  }
};

const toneShift = async (req, res) => {
  try {
    const { text, targetTone } = req.body;
    if (!text || !targetTone) return res.status(400).json({ message: "Text and targetTone required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const prompt = `Rewrite the following text so that the tone is explicitly ${targetTone}. Maintain the core events but change the style, vocabulary, and mood. Only output the rewritten text:\n\n${text}`;
    const result = await invoke(prompt, { task: "edit", userPrefs, userApiKeys });
    res.status(200).json({ result, source: "langchain" });
  } catch (err) {
    res.status(500).json({ message: "AI service error" });
  }
};

const translate = async (req, res) => {
  try {
    const { text, targetLanguage } = req.body;
    if (!text || !targetLanguage) return res.status(400).json({ message: "Required fields missing" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const prompt = `Translate to ${targetLanguage}. Only output translation:\n\n${text}`;
    const result = await invoke(prompt, { task: "edit", userPrefs, userApiKeys });
    res.status(200).json({ result, source: "langchain" });
  } catch (err) {
    res.status(500).json({ message: "Translation error" });
  }
};

const generateDescription = async (req, res) => {
  try {
    const { title, genres, chapterContent } = req.body;
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const prompt = `Write a compelling book blurb (3-4 sentences) for a ${genres?.join(", ") || "fiction"} book titled "${title}". Sample:\n\n${chapterContent?.substring(0, 500) || "N/A"}\n\nOnly output description.`;
    const result = await invoke(prompt, { task: "summarize", userPrefs, userApiKeys });
    res.status(200).json({ result, source: "langchain" });
  } catch (err) {
    res.status(500).json({ message: "AI service error" });
  }
};

const generateStory = async (req, res) => {
  try {
    const { prompt: userPrompt, chaptersCount, language, wordLimit, tone, includeMedia } = req.body;
    if (!userPrompt) return res.status(400).json({ message: "Prompt is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    let mediaInstruction = "";
    if (includeMedia) {
      mediaInstruction = `If you want to include an image at a key scene, output an HTML image tag using this exact format: <img src="https://image.pollinations.ai/prompt/Scene%20Description" alt="Scene Description" style="width:100%; border-radius:8px; margin: 20px 0;" />. Replace 'Scene%20Description' with a highly descriptive prompt for the image, URL-encoded. You can include up to one image per chapter.`;
    }

    const systemPrompt = `You are an expert, professional novelist. The user wants you to write a complete story based on this prompt: "${userPrompt}".
    
    Constraints:
    - Total Chapters: Exactly ${chaptersCount || 3}
    - Language: ${language || "English"}
    - Target Word Count Per Chapter: Approximately ${wordLimit || 500} words
    - Tone/Style: ${tone || "Creative and engaging"}
    ${mediaInstruction}
    
    Output Format:
    You MUST output ONLY a strictly valid JSON array of objects. Do NOT wrap the JSON in markdown code blocks (\`\`\`json). Do NOT add any preamble or postamble text.
    Format exactly like this:
    [
      {
        "title": "Chapter 1: Title Here",
        "content": "Full chapter content here... \\n\\n More paragraphs..."
      },
      ...
    ]
    `;

    let result = await invoke(systemPrompt, { task: "draft", userPrefs, userApiKeys });

    // Clean up potential markdown formatting
    if (result.startsWith("```json")) {
      result = result.replace(/^```json/, "").replace(/```$/, "");
    } else if (result.startsWith("```")) {
      result = result.replace(/^```/, "").replace(/```$/, "");
    }

    const parsedData = parseAIJson(result);
    if (!Array.isArray(parsedData) || parsedData.length === 0 || parsedData.length > 20) throw new Error("AI returned an invalid chapter list");
    res.status(200).json({ chapters: parsedData });
  } catch (err) {
    logger.error({ err }, "AI generate-story error");
    res.status(500).json({ message: "Failed to generate story" });
  }
};

const fleshItOut = async (req, res) => {
  try {
    const { text, genre, tone, storyContext, chapters, currentChapterIdx } = req.body;
    if (!text) return res.status(400).json({ message: "Text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const ragContext = buildRAGContext({
      storyContext: storyContext || {},
      chapters: chapters || [],
      currentChapterIdx: currentChapterIdx || 0,
      genre: genre || "fiction",
    });

    const ragBlock = ragContext ? `\n\n${ragContext}\n\n` : "";

    const prompt = `You are an elite literary author specializing in transforming simple descriptions into breathtaking prose.
${ragBlock}
Transform the user's rough description into vivid, immersive writing:

1. **Show, Don't Tell**: Replace emotions with physical reactions and sensory details.
2. **Sensory Depth**: Include at least 3 senses.
3. **Emotional Resonance**: Convey emotion through action and environment.
4. **Pacing**: Short sentences for tension, long for atmosphere.
5. **Voice Consistency**: Match the tone "${tone || "literary fiction"}".

Keep the same events. Do NOT change WHAT happens — only HOW it is described. Write 2-4 paragraphs.

User's rough description:
"${text}"

Only output the fleshed-out prose:`;

    const result = await invoke(prompt, { task: "draft", userPrefs, userApiKeys });
    res.status(200).json({ result, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Flesh-it-out error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

const multiAgentWrite = async (req, res) => {
  try {
    const { text, genre, tone, storyContext, chapters, currentChapterIdx } = req.body;
    if (!text) return res.status(400).json({ message: "Text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const ragContext = buildRAGContext({
      storyContext: storyContext || {},
      chapters: chapters || [],
      currentChapterIdx: currentChapterIdx || 0,
      genre: genre || "fiction",
    });
    const ragBlock = ragContext ? `\n\n${ragContext}\n\n` : "";
    const toneInstruction = tone ? `Tone: ${tone}.` : "";

    const results = await chainInvoke([
      {
        role: "beats",
        task: "brainstorm",
        prompt: `You are a story structure expert. Parse this raw input into clear "Story Beats".
${ragBlock}
Rules: Extract every event, action, emotional shift. Number sequentially. 1-2 sentences each.

User's raw input: "${text}"

Output beats:
Beat 1: ...`,
      },
      {
        role: "draft",
        task: "draft",
        prompt: (beats) => `You are a professional novelist writing a ${genre || "fiction"} story. ${toneInstruction}
${ragBlock}
Write immersive, publication-quality prose from these beats. 3-5 paragraphs. Use sensory details, dialogue, emotional depth.

Story Beats:
${beats}

Only output the prose:`,
      },
      {
        role: "final",
        task: "edit",
        prompt: (draft) => `You are a senior literary editor. Review and polish this draft.
${ragBlock}
Original intent: "${text}"

Draft:
${draft}

Checklist: faithful to intent, good pacing, no clichés, consistent with context, natural dialogue.

Output ONLY the final polished version:`,
      },
    ], { userPrefs, userApiKeys });

    res.status(200).json({
      beats: results.beats,
      draft: results.draft,
      final: results.final,
      source: "langchain",
    });
  } catch (err) {
    logger.error({ err }, "Multi-agent write error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

const generateVariations = async (req, res) => {
  try {
    const { text, genre, storyContext, chapters, currentChapterIdx } = req.body;
    if (!text) return res.status(400).json({ message: "Text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);

    const ragContext = buildRAGContext({
      storyContext: storyContext || {},
      chapters: chapters || [],
      currentChapterIdx: currentChapterIdx || 0,
      genre: genre || "fiction",
    });
    const ragBlock = ragContext ? `\n\n${ragContext}\n\n` : "";

    const prompt = `Generate exactly 3 DISTINCT scene variations from this idea. Each 2-3 paragraphs.
${ragBlock}
User's idea: "${text}"
Genre: ${genre || "fiction"}

**Variation 1 — ACTION-FOCUSED**: Fast-paced, kinetic prose.
**Variation 2 — EMOTION-FOCUSED**: Deep, introspective prose.
**Variation 3 — DIALOGUE-DRIVEN**: Story told through dialogue.

Output ONLY valid JSON array:
[{"style": "Action", "content": "..."}, {"style": "Emotion", "content": "..."}, {"style": "Dialogue", "content": "..."}]`;

    let result = await invoke(prompt, { task: "draft", userPrefs, userApiKeys });
    result = result.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    const variations = parseAIJson(result);
    res.status(200).json({ variations, source: "langchain" });
  } catch (err) {
    logger.error({ err }, "Generate variations error");
    res.status(500).json({ message: "AI service temporarily unavailable" });
  }
};

// Generate two parallel "what if" chapter branches.
const branchChapter = async (req, res) => {
  try {
    const { text, divergence, genre, storyContext, chapters, currentChapterIdx } = req.body;
    if (!text?.trim()) return res.status(400).json({ message: "Chapter text is required" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);
    const ragContext = buildRAGContext({ storyContext, chapters, currentChapterIdx, genre });
    const prompt = `You are a story architect exploring a consequential fork in a narrative.
${ragContext}

Current chapter ending:
${text.replace(/<[^>]+>/g, "").slice(-2500)}

Divergence question: ${divergence || "What are two dramatically different choices the protagonist could make next?"}

Write two distinct continuations of 3-5 paragraphs each. Output ONLY valid JSON:
{"branches":[{"label":"Timeline A — concise choice","content":"...","consequences":["...","..."]},{"label":"Timeline B — concise choice","content":"...","consequences":["...","..."]}]}`;
    const result = await invoke(prompt, { task: "brainstorm", userPrefs, userApiKeys });
    res.status(200).json({ ...parseAIJson(result), source: "langchain" });
  } catch (error) {
    logger.error({ err: error }, "Branch chapter error");
    res.status(500).json({ message: "Failed to create alternate timelines" });
  }
};

// Turn selected canvas ingredients into an executable scene draft.
const weaveScene = async (req, res) => {
  try {
    const { nodes = [], edges = [], genre, tone } = req.body;
    if (nodes.length < 2) return res.status(400).json({ message: "Connect at least two story nodes" });
    const { userPrefs, userApiKeys } = await getUserModelConfig(req.user?.id);
    const ingredients = nodes.map(node => `- ${node.type}: ${node.label} — ${node.content || ""}`).join("\n");
    const connections = edges.map(edge => `${edge.sourceLabel || edge.source} -> ${edge.targetLabel || edge.target}`).join("\n");
    const prompt = `Weave the supplied story-canvas ingredients into one cohesive 700-1000 word ${genre || "fiction"} scene.
Tone: ${tone || "cinematic and character-driven"}

Ingredients:
${ingredients}

Connections:
${connections || "Use the listed order and causal logic."}

Respect every supplied element. Start directly with polished prose; no title, notes, or markdown.`;
    const content = await invoke(prompt, { task: "draft", userPrefs, userApiKeys });
    res.status(200).json({ content, source: "langchain" });
  } catch (error) {
    logger.error({ err: error }, "Scene weave error");
    res.status(500).json({ message: "Failed to weave scene" });
  }
};

module.exports = {
  writeAssist,
  brainstorm,
  outline,
  toneShift,
  translate,
  generateDescription,
  generateStory,
  fleshItOut,
  multiAgentWrite,
  generateVariations,
  branchChapter,
  weaveScene,
};
