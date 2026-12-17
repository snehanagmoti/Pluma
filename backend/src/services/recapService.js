// Chapter recaps ("Previously on…") for readers returning to a book.
//
// Cost and scale: a recap depends only on the chapters before it, so it is
// stored per chapter and shared by every reader. It is rebuilt only when one
// of those chapters changes (detected by a fingerprint of their ids and
// versions). Concurrent requests for the same recap in one process share a
// single generation.
//
// AI is used only when the author turned on AI recaps for the book (billed to
// the author's own key, or the server key if one is configured). Otherwise
// the recap is assembled from the chapter summaries the editor already keeps,
// falling back to each chapter's opening lines. Readers never pay, and a
// missing or failing AI provider never breaks reading.
const crypto = require("crypto");
const Chapter = require("../models/Chapter");
const ChapterRecap = require("../models/ChapterRecap");
const logger = require("../utils/logger");

const MAX_SOURCE_CHAPTERS = 30; // older chapters are covered by the earlier recap
const MAX_NEW_SUMMARIES = 5; // per recap request, to bound AI calls
const inFlight = new Map();

const plain = html => String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const openingLines = (html, max = 240) => {
  const text = plain(html);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentenceEnd = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return `${sentenceEnd > 80 ? cut.slice(0, sentenceEnd + 1) : cut.replace(/\s+\S*$/, "")}…`;
};

const fingerprint = chapters => crypto.createHash("sha1").update(chapters.map(chapter => `${chapter._id}:${chapter.version}`).join("|")).digest("hex");

// Without AI: the last few chapters, one line each, newest last.
const assembleRecap = chapters => chapters.slice(-4)
  .map(chapter => `${chapter.title}: ${chapter.summary?.trim() || openingLines(chapter.content)}`)
  .join("\n\n")
  .slice(0, 3000);

const aiRecap = async (book, earlier, previousRecap) => {
  const { invoke } = require("../utils/langchainService");
  const { getUserModelConfig } = require("../controllers/ai/shared");
  const { generateChapterSummary } = require("../utils/storyContextRAG");
  const config = await getUserModelConfig(book.userId);
  const callAI = prompt => invoke(prompt, { task: "summarize", ...config });

  // Fill in missing chapter summaries, most recent first, and keep them: the
  // editor's AI context uses the same field.
  let generated = 0;
  for (const chapter of [...earlier].reverse()) {
    if (chapter.summary?.trim() || generated >= MAX_NEW_SUMMARIES) continue;
    const summary = await generateChapterSummary(callAI, chapter.title, chapter.content);
    generated += 1;
    if (summary) {
      chapter.summary = summary.slice(0, 5000);
      await Chapter.updateOne({ _id: chapter._id, version: chapter.version }, { $set: { summary: chapter.summary } });
    }
  }

  const outline = earlier.map((chapter, i) => `${i + 1}. ${chapter.title}: ${chapter.summary?.trim() || openingLines(chapter.content, 400)}`).join("\n");
  const prompt = `You write the short "Previously on…" recap a reader sees before continuing a novel.
Using only the chapter notes below, recap the story so far in 3 to 5 sentences of plain prose, present tense, focusing on what matters for the next chapter: where the main characters are, what they want, and any open questions. Do not invent events and do not reveal anything beyond these notes. Output only the recap.
${previousRecap ? `\nEarlier recap (for chapters before these notes):\n${previousRecap}\n` : ""}
Book: "${book.title}"
Chapter notes:
${outline}`;
  const text = (await callAI(prompt)).trim();
  if (!text) throw new Error("Empty AI recap");
  return text.slice(0, 3000);
};

const buildRecap = async (book, chapter) => {
  const earlier = await Chapter.find({ book: book._id, order: { $lt: chapter.order } })
    .select("title content summary version order").sort({ order: -1 }).limit(MAX_SOURCE_CHAPTERS).lean();
  if (!earlier.length) return null;
  earlier.reverse();
  const sourceHash = fingerprint(earlier);
  const existing = await ChapterRecap.findOne({ chapter: chapter._id }).lean();
  const wantsAi = Boolean(book.aiRecaps);
  if (existing && existing.sourceHash === sourceHash && (existing.method === "ai" || !wantsAi)) return existing;

  let text;
  let method = "summaries";
  if (wantsAi) {
    try {
      // Chapters older than the window are covered by the first one's recap.
      const older = earlier.length === MAX_SOURCE_CHAPTERS
        ? await ChapterRecap.findOne({ chapter: earlier[0]._id }).select("text").lean()
        : null;
      text = await aiRecap(book, earlier, older?.text);
      method = "ai";
    } catch (err) {
      logger.warn({ err: err.message, bookId: String(book._id) }, "AI recap failed; using chapter summaries");
    }
  }
  if (!text) text = assembleRecap(earlier);
  if (!text) return null;
  return ChapterRecap.findOneAndUpdate(
    { chapter: chapter._id },
    { $set: { book: book._id, sourceHash, text, method } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
};

const getRecap = (book, chapter) => {
  const key = String(chapter._id);
  if (!inFlight.has(key)) {
    inFlight.set(key, buildRecap(book, chapter).finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
};

module.exports = { getRecap, assembleRecap, openingLines };
