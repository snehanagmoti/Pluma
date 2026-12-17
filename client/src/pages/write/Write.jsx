import React, { useState, useEffect, useMemo, useRef } from "react";
import "./Write.css";
import Topbar from "../../components/topbar/Topbar";
import API from "../../config/axios";
import RelationshipWeb from "../../components/relationshipWeb/RelationshipWeb";
import { useNavigate, useParams } from "react-router-dom";
import { FaPlus, FaTrash, FaMagic, FaFeatherAlt, FaCheckCircle, FaBookOpen, FaChartLine, FaComments, FaShieldAlt, FaColumns, FaCodeBranch, FaHeadphones, FaPlay, FaStop } from "react-icons/fa";
import { MdAutoFixHigh, MdOutlineClose, MdAutoAwesome, MdBrush, MdAccountTree, MdGroups, MdHighlight, MdHub, MdAlternateEmail, MdHistory } from "react-icons/md";
import ReactQuill, { Quill } from "react-quill-new";
import QuillCursors from "quill-cursors";
import useChapterSync from "./useChapterSync";
import StoryBiblePanel from "./StoryBiblePanel";
import useSoundscape from "./useSoundscape";
import CharacterChatModal from "./modals/CharacterChatModal";
import WritersRoomModal from "./modals/WritersRoomModal";
import StoryGeneratorModal from "./modals/StoryGeneratorModal";
import ChapterHistoryModal from "./modals/ChapterHistoryModal";
import useWritingGoal from "./useWritingGoal";
import ReleaseScheduler from "./ReleaseScheduler";
import RecapSetting from "./RecapSetting";
import useLiveCollab from "./useLiveCollab";
import CoAuthorsPanel from "./CoAuthorsPanel";
import { useSocketEvent } from "../../realtime/socket";

Quill.register("modules/cursors", QuillCursors);
const EDITOR_MODULES = { cursors: { transformOnTextChange: true } };
import "react-quill-new/dist/quill.snow.css";

const GENRE_OPTIONS = [
  "fiction", "non-fiction", "fantasy", "romance", "mystery", "thriller",
  "science fiction", "horror", "adventure", "historical", "biography",
  "self-help", "poetry", "drama", "comedy", "children", "young adult"
];

export default function Write() {
  const navigate = useNavigate();
  const { bookId } = useParams();

  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [genres, setGenres] = useState([]);
  const [cover, setCover] = useState("");
  const [chapters, setChapters] = useState([{ title: "Chapter 1", content: "", summary: "" }]);
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [privacy, setPrivacy] = useState("public");
  const [aiRecaps, setAiRecaps] = useState(null);
  const [coAuthors, setCoAuthors] = useState([]);
  const [viewerRole, setViewerRole] = useState("author");
  const [projectStatus, setProjectStatus] = useState("draft");
  const [publishing, setPublishing] = useState(false);
  const [autoSaved, setAutoSaved] = useState(false);
  const [projectLoading, setProjectLoading] = useState(true);
  const [saveError, setSaveError] = useState("");

  // AI Panel (existing)
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState("");
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [tone, setTone] = useState("");

  // Story Generator Wizard (existing)
  const [showStoryModal, setShowStoryModal] = useState(false);
  const [storyForm, setStoryForm] = useState({
    prompt: "",
    chaptersCount: 3,
    language: "English",
    wordLimit: 500,
    tone: "Creative",
    includeMedia: true
  });
  const [isGeneratingStory, setIsGeneratingStory] = useState(false);

  // ─── NEW STATE: Story Context (RAG) ───
  const [showContextPanel, setShowContextPanel] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [storyContext, setStoryContext] = useState({
    characters: [],
    locations: [],
    factions: [],
    items: [],
    snippets: [],
    worldRules: [],
    plotSummary: "",
    tone: "",
    authorStyleGuide: "",
  });

  // ─── NEW STATE: Character Chat ───
  const [showCharacterChat, setShowCharacterChat] = useState(false);
  const [chatCharacter, setChatCharacter] = useState("");
  const [chatHistory, setChatHistory] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);

  // ─── NEW STATE: Continuity Audit ───
  const [showAudit, setShowAudit] = useState(false);
  const [auditResult, setAuditResult] = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);

  // ─── NEW STATE: Multi-Agent Writer's Room ───
  const [showWritersRoom, setShowWritersRoom] = useState(false);
  const [writersRoomInput, setWritersRoomInput] = useState("");
  const [writersRoomStep, setWritersRoomStep] = useState(0); // 0=idle, 1=interpreting, 2=drafting, 3=polishing, 4=done
  const [writersRoomResult, setWritersRoomResult] = useState({ beats: "", draft: "", final: "" });

  // ─── NEW STATE: Variations ───
  const [showVariations, setShowVariations] = useState(false);
  const [variations, setVariations] = useState([]);
  const [activeVariation, setActiveVariation] = useState(0);
  const [variationsLoading, setVariationsLoading] = useState(false);

  // ─── NEW STATE: Narrative Analysis ───
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [narrativeAnalysis, setNarrativeAnalysis] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);

  // ─── Advanced Writer Lab ───
  const [showBranches, setShowBranches] = useState(false);
  const [branchPrompt, setBranchPrompt] = useState("");
  const [branches, setBranches] = useState([]);
  const [branchLoading, setBranchLoading] = useState(false);
  const [showBetaReaders, setShowBetaReaders] = useState(false);
  const [betaReaders, setBetaReaders] = useState([]);
  const [betaLoading, setBetaLoading] = useState(false);
  const [showRelationships, setShowRelationships] = useState(false);
  const [relationshipData, setRelationshipData] = useState(null);
  const [relationshipLoading, setRelationshipLoading] = useState(false);
  const [showTellPanel, setShowTellPanel] = useState(false);
  const [showTellFindings, setShowTellFindings] = useState([]);
  const [showTellLoading, setShowTellLoading] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [focusConfig, setFocusConfig] = useState({ soundscape: "rain", palette: "midnight", mood: "quiet creative focus", reason: "" });
  const [loreQuery, setLoreQuery] = useState(null);

  const chatMessagesRef = useRef(null);
  const quillRef = useRef(null);
  const currentUser = useMemo(() => { try { return JSON.parse(localStorage.getItem("user") || "null"); } catch { return null; } }, []);
  const { startSoundscape, stopSoundscape } = useSoundscape();
  const [projectReady, setProjectReady] = useState(false);
  const activeChapterId = chapters[activeChapterIdx]?._id ? String(chapters[activeChapterIdx]._id) : null;
  const collab = useLiveCollab({
    bookId,
    chapterId: activeChapterId,
    quillRef,
    enabled: projectReady && (coAuthors.length > 0 || viewerRole === "coauthor"),
    user: currentUser,
  });
  const chapterSync = useChapterSync({
    bookId,
    chapters,
    setChapters,
    enabled: projectReady,
    // While co-writing, only the session's leader saves the shared chapter.
    shouldSave: chapter => !(collab.active && String(chapter._id) === activeChapterId && !collab.leader),
    onSaved: collab.announceSaved,
  });
  // The leader saved: adopt the new version as our own baseline.
  useSocketEvent("collab:saved", ({ chapterId, version }) => {
    setChapters(current => {
      const next = current.map(chapter => (String(chapter._id) === chapterId ? { ...chapter, version } : chapter));
      chapterSync.trackSaved(next.filter(chapter => String(chapter._id) === chapterId));
      return next;
    });
  });
  const { markSaved } = chapterSync;

  // Build the RAG payload to send with AI requests
  // The server loads the rest of the manuscript itself (see the API's
  // storyContext middleware); only the live, possibly unsaved current chapter
  // and Story Bible travel with the request, so long books stay well under
  // the AI payload limit.
  const buildRAGPayload = () => {
    const current = chapters[activeChapterIdx] || {};
    return {
      bookId,
      storyContext,
      currentChapter: { title: current.title || "", content: current.content || "", summary: current.summary || "" },
      currentChapterIdx: activeChapterIdx,
      genre: genres[0] || "fiction",
      tone,
    };
  };

  const loreEntries = useMemo(() => [
    ...(storyContext.characters || []).map(entry => ({ label: entry.name, type: "Character", description: entry.description || (entry.traits || []).join(", ") })),
    ...(storyContext.locations || []).map(entry => ({ label: entry.name, type: "Location", description: entry.description || entry.sensoryDetails })),
    ...(storyContext.factions || []).map(entry => ({ label: entry.name, type: "Faction", description: entry.description || entry.goals })),
    ...(storyContext.items || []).map(entry => ({ label: entry.name, type: "Item", description: entry.description || entry.significance })),
    ...(storyContext.snippets || []).map(entry => ({ label: entry.label, type: "Lore", description: entry.content })),
  ].filter(entry => entry.label), [storyContext]);

  const currentPlainText = useMemo(
    () => (chapters[activeChapterIdx]?.content || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "),
    [activeChapterIdx, chapters]
  );

  const detectedLore = useMemo(
    () => loreEntries.filter(entry => currentPlainText.toLowerCase().includes(entry.label.toLowerCase())),
    [currentPlainText, loreEntries]
  );

  // The database is the source of truth; localStorage is only an emergency,
  // per-project recovery copy for offline/browser-crash protection.
  // Book details (title, Story Bible, ...) save here; chapter text saves one
  // chapter at a time through useChapterSync.
  useEffect(() => {
    if (!bookId || !projectReady) return undefined;
    const saveTimer = setTimeout(async () => {
      const details = { title, desc, genres, cover, privacy, storyContext };
      try {
        await API.put(`/books/${bookId}`, { ...details, status: projectStatus });
        setSaveError("");
        setAutoSaved(true);
        setTimeout(() => setAutoSaved(false), 1800);
      } catch (error) {
        setSaveError("Offline copy saved — cloud save will retry after your next edit.");
      }
    }, 1400);
    return () => clearTimeout(saveTimer);
  }, [bookId, projectReady, title, desc, genres, cover, privacy, projectStatus, storyContext]);

  useEffect(() => {
    if (!bookId || !projectReady) return undefined;
    const backupTimer = setTimeout(() => {
      try {
        localStorage.setItem(`pluma_draft_${bookId}`, JSON.stringify({ title, desc, genres, cover, chapters, privacy, storyContext, status: projectStatus }));
      } catch (error) { /* storage full: the server copy is still authoritative */ }
    }, 2000);
    return () => clearTimeout(backupTimer);
  }, [bookId, projectReady, title, desc, genres, cover, chapters, privacy, projectStatus, storyContext]);

  useEffect(() => {
    if (chapterSync.status === "saved") {
      setSaveError("");
      setAutoSaved(true);
      const timer = setTimeout(() => setAutoSaved(false), 1800);
      return () => clearTimeout(timer);
    }
    if (chapterSync.status === "error" && !chapterSync.conflict) setSaveError("Offline copy saved — cloud save will retry after your next edit.");
    return undefined;
  }, [chapterSync.status, chapterSync.conflict]);

  // Load the selected project. This is what lets each writer own many books.
  useEffect(() => {
    if (!bookId) {
      navigate("/projects", { replace: true });
      return undefined;
    }
    let active = true;
    setProjectReady(false);
    setProjectLoading(true);
    const applyDraft = draft => {
      if (!active || !draft) return;
      setTitle(draft.title || "");
      setDesc(draft.desc || "");
      setGenres(draft.genres || []);
      setCover(draft.cover || "");
      setChapters(draft.chapters?.length ? draft.chapters : [{ title: "Chapter 1", content: "", summary: "" }]);
      setPrivacy(draft.privacy || "private");
      setProjectStatus(draft.status || (draft.privacy === "public" ? "published" : "draft"));
      setStoryContext(prev => ({
        ...prev,
        ...(draft.storyContext || {}),
        characters: draft.storyContext?.characters || [],
        locations: draft.storyContext?.locations || [],
        factions: draft.storyContext?.factions || [],
        items: draft.storyContext?.items || [],
        snippets: draft.storyContext?.snippets || [],
        worldRules: draft.storyContext?.worldRules || [],
      }));
    };
    const loadProject = async () => {
      try {
        const [response, chapterResponse] = await Promise.all([
          API.get(`/books/${bookId}`),
          API.get(`/books/${bookId}/chapters`, { params: { content: 1 } }),
        ]);
        const loaded = chapterResponse.data.chapters || [];
        applyDraft({ ...response.data, chapters: loaded });
        setAiRecaps(Boolean(response.data.aiRecaps));
        setCoAuthors(response.data.coAuthors || []);
        setViewerRole(response.data.viewerRole || "author");
        markSaved(loaded);
      } catch (error) {
        const recovery = localStorage.getItem(`pluma_draft_${bookId}`);
        if (recovery) {
          try { applyDraft(JSON.parse(recovery)); setSaveError("Recovered the browser backup; reconnect to save it to your account."); } catch (parseError) { /* unreadable backup */ }
        } else if (active) {
          alert(error.response?.data?.message || "This writing project could not be opened.");
          navigate("/projects", { replace: true });
        }
      } finally {
        if (active) {
          setProjectReady(true);
          setProjectLoading(false);
        }
      }
    };
    loadProject();
    return () => { active = false; };
  }, [bookId, navigate, markSaved]);

  useEffect(() => {
    const wovenScene = sessionStorage.getItem(`pluma_woven_scene_${bookId}`);
    if (!wovenScene) return undefined;
    sessionStorage.removeItem(`pluma_woven_scene_${bookId}`);
    const safeScene = wovenScene
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
    const insertTimer = setTimeout(() => {
      setChapters(current => {
        const next = [...current];
        const target = Math.min(activeChapterIdx, next.length - 1);
        next[target] = { ...next[target], content: `${next[target].content || ""}<p><br></p><p>${safeScene.replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>")}</p>` };
        return next;
      });
      setAutoSaved(true);
    }, 0);
    return () => clearTimeout(insertTimer);
  }, [activeChapterIdx, bookId]);

  useEffect(() => {
    if (!quillRef.current || loreEntries.length === 0) return;
    const highlightTimer = setTimeout(() => {
      const editor = quillRef.current?.getEditor();
      if (!editor) return;
      const editorText = editor.getText();
      loreEntries.forEach(entry => {
        let start = editorText.toLowerCase().indexOf(entry.label.toLowerCase());
        while (start >= 0) {
          editor.formatText(start, entry.label.length, { background: "#fff0a8" }, "silent");
          start = editorText.toLowerCase().indexOf(entry.label.toLowerCase(), start + entry.label.length);
        }
      });
    }, 250);
    return () => clearTimeout(highlightTimer);
  }, [currentPlainText, loreEntries]);

  useEffect(() => {
    if (showCharacterChat && chatMessagesRef.current) {
      chatMessagesRef.current.scrollTop = chatMessagesRef.current.scrollHeight;
    }
  }, [chatHistory, chatLoading, showCharacterChat]);

  // ═══════════════════════════════════════════════════════════
  // EXISTING HANDLERS (unchanged)
  // ═══════════════════════════════════════════════════════════

  const handleAddChapter = async () => {
    try {
      const res = await API.post(`/books/${bookId}/chapters`, { title: `Chapter ${chapters.length + 1}` });
      const created = { ...res.data, content: res.data.content || "", summary: res.data.summary || "" };
      chapterSync.trackSaved([created]);
      setChapters(current => [...current, created]);
      setActiveChapterIdx(chapters.length);
    } catch (error) {
      alert(error.response?.data?.message || "Could not add a chapter. Check your connection and try again.");
    }
  };

  const handleRemoveChapter = async (idx) => {
    if (chapters.length <= 1) return;
    const target = chapters[idx];
    if (!window.confirm(`Delete "${target.title || "this chapter"}"? This cannot be undone.`)) return;
    try {
      if (target._id) await API.delete(`/books/${bookId}/chapters/${target._id}`);
      const updated = chapters.filter((_, i) => i !== idx);
      setChapters(updated);
      setActiveChapterIdx(Math.min(activeChapterIdx, updated.length - 1));
    } catch (error) {
      alert(error.response?.data?.message || "Could not delete the chapter.");
    }
  };

  const handleChapterChange = (field, value) => {
    // Functional update: live co-writing can deliver several edits per render.
    setChapters(current => current.map((chapter, index) => (index === activeChapterIdx ? { ...chapter, [field]: value } : chapter)));
  };

  const handleGenreToggle = (genre) => {
    setGenres(prev =>
      prev.includes(genre)
        ? prev.filter(g => g !== genre)
        : prev.length < 5 ? [...prev, genre] : prev
    );
  };

  // AI Writing Assistant (existing — now sends RAG context)
  const handleAiAction = async (action) => {
    const content = chapters[activeChapterIdx]?.content;
    if (!content?.trim()) return;

    setAiLoading(true);
    setShowAiPanel(true);
    setAiResult("");
    try {
      const res = await API.post("/ai/write-assist", {
        text: content.replace(/<[^>]+>/g, "").substring(Math.max(0, content.length - 2000)),
        action,
        genre: genres[0] || "fiction",
        tone,
        ...buildRAGPayload(),
      });
      setAiResult(res.data.result);
    } catch (err) {
      setAiResult("AI assistant is temporarily unavailable. Please try again.");
    }
    setAiLoading(false);
  };

  const handleAiSpecial = async (endpoint) => {
    const content = chapters[activeChapterIdx]?.content || desc;
    if (!content?.trim() && endpoint !== 'brainstorm') return;

    setAiLoading(true);
    setShowAiPanel(true);
    setAiResult("");
    try {
      let payload = { text: content, genre: genres[0] || "fiction" };
      if (endpoint === 'tone-shift') payload.targetTone = tone || "dramatic";
      if (endpoint === 'brainstorm') payload = { genre: genres[0] || "fiction", context: title || "epic story" };

      const res = await API.post(`/ai/${endpoint}`, payload);
      setAiResult(res.data.result);
    } catch (err) {
      setAiResult("AI assistant is temporarily unavailable.");
    }
    setAiLoading(false);
  };

  const handleGenerateDesc = async () => {
    setAiLoading(true);
    try {
      const res = await API.post("/ai/generate-description", {
        title,
        genres,
        chapterContent: chapters[0]?.content,
      });
      setDesc(res.data.result);
    } catch (err) {
      console.error("Description generation failed:", err);
    }
    setAiLoading(false);
  };

  const handleGenerateStory = async (e) => {
    e.preventDefault();
    if (!storyForm.prompt) return alert("Please provide a prompt");
    setIsGeneratingStory(true);
    try {
      const res = await API.post("/ai/generate-story", storyForm);
      if (res.data.chapters && res.data.chapters.length > 0) {
        const replaced = await API.put(`/books/${bookId}/chapters`, { chapters: res.data.chapters.map(ch => ({ title: ch.title, content: ch.content, summary: "" })) });
        markSaved(replaced.data.chapters);
        setChapters(replaced.data.chapters);
        setActiveChapterIdx(0);
        setShowStoryModal(false);
      }
    } catch (err) {
      console.error(err);
      alert("Failed to generate story: " + err.message);
    }
    setIsGeneratingStory(false);
  };

  const insertAiResult = () => {
    if (!aiResult) return;
    insertIntoActiveChapter(aiResult);
    setShowAiPanel(false);
    setAiResult("");
  };

  const handlePublish = async () => {
    if (!title.trim()) return alert("Please add a title");
    if (!chapters[0]?.content.trim()) return alert("Please add some content");

    setPublishing(true);
    try {
      const chaptersSaved = await chapterSync.flush();
      if (!chaptersSaved || chapterSync.conflict) {
        alert("Some chapters haven't saved yet. Resolve the save warning, then publish again.");
        setPublishing(false);
        return;
      }
      await API.put(`/books/${bookId}`, {
        title,
        desc,
        genres,
        cover: cover || undefined,
        privacy,
        storyContext,
        status: "published",
      });
      setProjectStatus("published");
      localStorage.removeItem(`pluma_draft_${bookId}`);
      navigate(`/book/${bookId}`);
    } catch (err) {
      alert("Failed to publish. Please try again.");
    }
    setPublishing(false);
  };

  // ═══════════════════════════════════════════════════════════
  // NEW HANDLERS — Agentic Features
  // ═══════════════════════════════════════════════════════════

  const handleAutoExtractCharacters = async () => {
    const allContent = chapters.map(ch => ch.content).join("\n");
    if (!allContent.replace(/<[^>]+>/g, "").trim()) return;

    setAiLoading(true);
    try {
      const res = await API.post("/ai/extract-characters", {
        text: allContent.replace(/<[^>]+>/g, "").substring(0, 5000),
      });
      if (res.data.characters && res.data.characters.length > 0) {
        setStoryContext(prev => ({
          ...prev,
          characters: [
            ...prev.characters,
            ...res.data.characters.filter(
              newC => !prev.characters.some(existC => existC.name.toLowerCase() === newC.name.toLowerCase())
            ),
          ],
        }));
      }
    } catch (err) {
      console.error("Auto-extract characters failed:", err);
    }
    setAiLoading(false);
  };

  // ── Flesh It Out Handler ──
  const handleFleshItOut = async () => {
    const content = chapters[activeChapterIdx]?.content;
    if (!content?.replace(/<[^>]+>/g, "").trim()) return;

    setAiLoading(true);
    setShowAiPanel(true);
    setAiResult("");
    try {
      const res = await API.post("/ai/flesh-it-out", {
        text: content.replace(/<[^>]+>/g, "").substring(Math.max(0, content.length - 2000)),
        genre: genres[0] || "fiction",
        tone,
        ...buildRAGPayload(),
      });
      setAiResult(res.data.result);
    } catch (err) {
      setAiResult("AI service temporarily unavailable.");
    }
    setAiLoading(false);
  };

  // ── Multi-Agent Writer's Room Handler ──
  const handleWritersRoom = async () => {
    if (!writersRoomInput.trim()) return;

    setWritersRoomStep(1); // Interpreting
    setWritersRoomResult({ beats: "", draft: "", final: "" });

    const timer2 = setTimeout(() => setWritersRoomStep(2), 3000);
    const timer3 = setTimeout(() => setWritersRoomStep(3), 7000);

    try {
      const resPromise = API.post("/ai/multi-agent-write", {
        text: writersRoomInput,
        genre: genres[0] || "fiction",
        tone,
        ...buildRAGPayload(),
      });

      const res = await resPromise;
      clearTimeout(timer2);
      clearTimeout(timer3);
      setWritersRoomStep(4);
      setWritersRoomResult({
        beats: res.data.beats,
        draft: res.data.draft,
        final: res.data.final,
      });
    } catch (err) {
      clearTimeout(timer2);
      clearTimeout(timer3);
      setWritersRoomStep(0);
      alert("Writer's Room failed. Please try again.");
    }
  };

  const insertWritersRoomResult = () => {
    if (!writersRoomResult.final) return;
    insertIntoActiveChapter(writersRoomResult.final);
    setShowWritersRoom(false);
    setWritersRoomStep(0);
    setWritersRoomResult({ beats: "", draft: "", final: "" });
    setWritersRoomInput("");
  };

  // ── Generate Variations Handler ──
  const handleGenerateVariations = async () => {
    const content = chapters[activeChapterIdx]?.content;
    if (!content?.replace(/<[^>]+>/g, "").trim()) return;

    setVariationsLoading(true);
    setShowVariations(true);
    setVariations([]);
    setActiveVariation(0);
    try {
      const res = await API.post("/ai/generate-variations", {
        text: content.replace(/<[^>]+>/g, "").substring(Math.max(0, content.length - 1500)),
        genre: genres[0] || "fiction",
        ...buildRAGPayload(),
      });
      setVariations(res.data.variations || []);
    } catch (err) {
      setShowVariations(false);
      alert("Failed to generate variations.");
    }
    setVariationsLoading(false);
  };

  const insertVariation = (idx) => {
    const variation = variations[idx];
    if (!variation) return;
    insertIntoActiveChapter(variation.content);
    setShowVariations(false);
    setVariations([]);
  };

  // ── Narrative Analysis Handler ──
  const handleAnalyzeNarrative = async () => {
    if (chapters.length === 0 || !chapters[0]?.content?.trim()) return;

    setAnalysisLoading(true);
    setShowAnalysis(true);
    setNarrativeAnalysis(null);
    try {
      const res = await API.post("/ai/analyze-narrative", {
        chapters: chapters.map(ch => ({
          title: ch.title,
          content: ch.content,
        })),
        storyContext,
        genre: genres[0] || "fiction",
      });
      setNarrativeAnalysis(res.data.analysis);
    } catch (err) {
      setShowAnalysis(false);
      alert("Failed to analyze narrative.");
    }
    setAnalysisLoading(false);
  };

  // ── Auto-summarize chapter for RAG ──
  const handleSummarizeChapter = async (idx) => {
    const ch = chapters[idx];
    if (!ch?.content?.replace(/<[^>]+>/g, "").trim()) return;

    try {
      const res = await API.post("/ai/summarize-chapter", {
        chapterTitle: ch.title,
        chapterContent: ch.content.replace(/<[^>]+>/g, ""),
      });
      if (res.data.summary) {
        const updated = [...chapters];
        updated[idx] = { ...updated[idx], summary: res.data.summary };
        setChapters(updated);
      }
    } catch (err) {
      console.error("Chapter summarize failed:", err);
    }
  };

  // ── Character Chat Handler ──
  const handleCharacterChat = async () => {
    if (!chatInput.trim() || !chatCharacter) return;

    const userMsg = { role: "user", content: chatInput };
    setChatHistory(prev => [...prev, userMsg]);
    setChatInput("");
    setChatLoading(true);

    try {
      const res = await API.post("/ai/chat-with-character", {
        characterName: chatCharacter,
        userMessage: chatInput,
        storyContext,
        chatHistory,
      });
      setChatHistory(prev => [...prev, { role: "character", content: res.data.response }]);
    } catch (err) {
      setChatHistory(prev => [...prev, { role: "character", content: "The character is unavailable right now..." }]);
    }
    setChatLoading(false);
  };

  const openCharacterChat = (charName) => {
    setChatCharacter(charName);
    setChatHistory([]);
    setChatInput("");
    setShowCharacterChat(true);
  };

  // ── Continuity Audit Handler ──
  const handleAuditChapter = async () => {
    if (!chapters[activeChapterIdx]?.content?.replace(/<[^>]+>/g, "").trim()) return;

    setAuditLoading(true);
    setShowAudit(true);
    setAuditResult(null);

    try {
      const res = await API.post("/ai/audit-chapter", {
        storyContext,
        chapters: chapters.map(ch => ({
          title: ch.title,
          content: ch.content,
          summary: ch.summary || "",
        })),
        chapterIdx: activeChapterIdx,
        genre: genres[0] || "fiction",
      });
      setAuditResult(res.data.audit);
    } catch (err) {
      setAuditResult({ issues: [], score: 0, summary: "Audit failed — AI service unavailable." });
    }
    setAuditLoading(false);
  };

  const insertIntoActiveChapter = (text) => {
    if (!text) return;
    const editor = quillRef.current?.getEditor?.();
    if (editor) {
      editor.insertText(Math.max(0, editor.getLength() - 1), `\n\n${text}`, "user");
      editor.setSelection(editor.getLength(), 0, "silent");
      return;
    }
    setChapters(current => {
      const next = [...current];
      next[activeChapterIdx] = { ...next[activeChapterIdx], content: `${next[activeChapterIdx].content || ""}\n\n${text}` };
      return next;
    });
  };

  const handleEditorContentChange = value => {
    handleChapterChange("content", value);
    const plain = value.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
    const mention = plain.match(/@([\w\s'’-]{0,40})$/);
    setLoreQuery(mention ? mention[1].trimStart() : null);
  };

  const insertLoreMention = entry => {
    const editor = quillRef.current?.getEditor?.();
    if (!editor) return;
    const range = editor.getSelection(true) || { index: editor.getLength() - 1, length: 0 };
    const queryLength = (loreQuery || "").length + 1;
    editor.deleteText(Math.max(0, range.index - queryLength), queryLength, "user");
    editor.insertText(Math.max(0, range.index - queryLength), entry.label, { background: "#fff0a8", bold: true }, "user");
    editor.insertText(Math.max(0, range.index - queryLength) + entry.label.length, " ", "user");
    setLoreQuery(null);
  };

  const handleBranchChapter = async () => {
    if (!currentPlainText.trim()) return;
    setShowBranches(true);
    setBranchLoading(true);
    setBranches([]);
    try {
      const res = await API.post("/ai/branch-chapter", {
        text: chapters[activeChapterIdx].content,
        divergence: branchPrompt,
        ...buildRAGPayload(),
      });
      setBranches(res.data.branches || []);
    } catch (error) {
      setBranches([]);
    } finally {
      setBranchLoading(false);
    }
  };

  const handleBetaRead = async () => {
    if (!currentPlainText.trim()) return;
    setShowBetaReaders(true);
    setBetaReaders([]);
    setBetaLoading(true);
    try {
      const res = await API.post("/ai/beta-read", {
        text: chapters[activeChapterIdx].content,
        genre: genres[0] || "fiction",
        storyContext,
      });
      setBetaReaders(res.data.readers || []);
    } catch (error) {
      setBetaReaders([]);
    } finally {
      setBetaLoading(false);
    }
  };

  const handleRelationshipMap = async () => {
    setShowRelationships(true);
    setRelationshipData(null);
    setRelationshipLoading(true);
    try {
      const res = await API.post("/ai/analyze-relationships", { chapters, storyContext });
      setRelationshipData(res.data);
    } catch (error) {
      setRelationshipData({ characters: (storyContext.characters || []).map(character => character.name), relationships: [] });
    } finally {
      setRelationshipLoading(false);
    }
  };

  const highlightShowTellFindings = findings => {
    const editor = quillRef.current?.getEditor?.();
    if (!editor) return;
    const editorText = editor.getText();
    findings.forEach(finding => {
      const index = editorText.indexOf(finding.original);
      if (index >= 0) editor.formatText(index, finding.original.length, { background: "#ffe08a" }, "silent");
    });
  };

  const handleShowDontTell = async () => {
    if (!currentPlainText.trim()) return;
    setShowTellPanel(true);
    setShowTellFindings([]);
    setShowTellLoading(true);
    try {
      const res = await API.post("/ai/show-dont-tell", { text: chapters[activeChapterIdx].content, genre: genres[0] || "fiction" });
      const findings = res.data.findings || [];
      setShowTellFindings(findings);
      setTimeout(() => highlightShowTellFindings(findings), 0);
    } catch (error) {
      setShowTellFindings([]);
    } finally {
      setShowTellLoading(false);
    }
  };

  const applyShowTellRewrite = (finding, rewrite) => {
    const editor = quillRef.current?.getEditor?.();
    if (!editor) return;
    const index = editor.getText().indexOf(finding.original);
    if (index >= 0) {
      editor.deleteText(index, finding.original.length, "user");
      editor.insertText(index, rewrite, "user");
      editor.setSelection(index + rewrite.length, 0, "silent");
    } else {
      insertIntoActiveChapter(rewrite);
    }
    setShowTellFindings(current => current.filter(item => item.original !== finding.original));
  };

  const toggleFocusMode = async () => {
    if (focusMode) {
      setFocusMode(false);
      stopSoundscape();
      return;
    }
    setFocusMode(true);
    startSoundscape("rain");
    try {
      const res = await API.post("/ai/detect-soundscape", { text: chapters[activeChapterIdx]?.content || "", tone: tone || storyContext.tone });
      setFocusConfig(res.data);
      startSoundscape(res.data.soundscape);
    } catch (error) {
      setFocusConfig(current => ({ ...current, reason: "Using a neutral rain soundscape." }));
    }
  };

  const wordCount = chapters[activeChapterIdx]?.content?.replace(/<[^>]+>/g, "").split(/\s+/).filter(Boolean).length || 0;
  const totalWords = useMemo(
    () => chapters.reduce((sum, chapter) => sum + (chapter.content?.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length || 0), 0),
    [chapters]
  );
  const writingGoal = useWritingGoal(bookId, totalWords, projectReady);
  const readingTime = Math.max(1, Math.ceil(wordCount / 200));

  if (projectLoading) {
    return <><Topbar /><div className="writeProjectLoading"><FaFeatherAlt /><p>Opening your writing project…</p></div></>;
  }

  return (
    <>
      {!focusMode && <Topbar />}
      <div className={`writePage ${focusMode ? `focusMode focusPalette-${focusConfig.palette}` : ""}`}>
        {focusMode && (
          <div className="focusModeBar">
            <div><FaHeadphones /><span><strong>{focusConfig.mood}</strong><small>{focusConfig.soundscape} soundscape · {focusConfig.reason}</small></span></div>
            <button onClick={() => startSoundscape(focusConfig.soundscape)} title="Restart soundscape"><FaPlay /></button>
            <button onClick={toggleFocusMode}><FaStop /> Exit focus</button>
          </div>
        )}
        <div className="writeContainer">

          {/* Left: Editor */}
          <div className="writeEditor">
            {chapterSync.conflict && (
              <div className="writeConflict" role="alert">
                <span><strong>“{chapterSync.conflict.title}”</strong> was changed in another tab or device. Which version do you want to keep?</span>
                <button onClick={chapterSync.keepMine}>Keep this tab's text</button>
                <button onClick={chapterSync.takeTheirs}>Load the other version</button>
              </div>
            )}
            <div className="writeEditorHeader">
              <FaFeatherAlt className="writeHeaderIcon" />
              <h1 className="writeHeaderTitle">{title || "Untitled Story"}</h1>
              <div className="writeHeaderActions">
                {autoSaved && (
                  <span className="autoSaveIndicator">
                    <FaCheckCircle /> Saved
                  </span>
                )}
                {saveError && <span className="writeSaveError" title={saveError}>Cloud save paused</span>}
                {chapterSync.status === "saving" && <span className="autoSaveIndicator">Saving…</span>}
                <button className="writeQuickLink" onClick={() => navigate("/projects")} title="Open all writing projects">
                  <FaBookOpen /> Projects
                </button>
                <button className="writeQuickLink" onClick={() => navigate(`/canvas?bookId=${bookId}`)} title="Open the visual Story Canvas">
                  <MdAccountTree /> Canvas
                </button>
                <button className="writeQuickLink" onClick={() => navigate(`/planning/${bookId}`)} title="Open the project planning board">
                  <FaColumns /> Planning
                </button>
                <button className="writeQuickLink writeFocusLink" onClick={toggleFocusMode} title="Enter an adaptive immersive writing mode">
                  <FaHeadphones /> Focus
                </button>
              </div>
            </div>

            <StoryBiblePanel
              storyContext={storyContext}
              setStoryContext={setStoryContext}
              open={showContextPanel}
              onToggle={() => setShowContextPanel(value => !value)}
              onAutoExtract={handleAutoExtractCharacters}
              onChatWith={openCharacterChat}
              aiLoading={aiLoading}
            />

            {/* Meta Fields (existing) */}
            <div className="writeMetaSection">
              <input
                className="writeTitleInput"
                placeholder="Your story title..."
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />

              <div className="writeDescRow">
                <textarea
                  className="writeDescInput"
                  placeholder="Write a compelling description..."
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  rows={3}
                />
                <button
                  className="aiDescBtn"
                  onClick={handleGenerateDesc}
                  disabled={aiLoading || !chapters[0]?.content}
                  title="Auto-generate description with AI"
                >
                  <MdAutoFixHigh /> AI
                </button>
              </div>

              <input
                className="writeCoverInput"
                placeholder="Cover image URL (optional)"
                value={cover}
                onChange={(e) => setCover(e.target.value)}
              />

              {/* Genres */}
              <div className="writeGenres">
                <span className="writeGenresLabel">Genres (pick up to 5):</span>
                <div className="writeGenreChips">
                  {GENRE_OPTIONS.map(g => (
                    <button
                      key={g}
                      className={`writeGenreChip ${genres.includes(g) ? 'active' : ''}`}
                      onClick={() => handleGenreToggle(g)}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="writePrivacyRow">
                <label>
                  <input type="radio" name="privacy" value="public" checked={privacy === "public"} onChange={(e) => setPrivacy(e.target.value)} />
                  <span>Public</span>
                </label>
                <label>
                  <input type="radio" name="privacy" value="private" checked={privacy === "private"} onChange={(e) => setPrivacy(e.target.value)} />
                  <span>Private</span>
                </label>
              </div>
            </div>

            {/* Chapter Tabs */}
            <div className="writeChapterTabs">
              {chapters.map((ch, i) => (
                <div
                  key={i}
                  className={`writeChapterTab ${activeChapterIdx === i ? 'active' : ''}`}
                  onClick={() => setActiveChapterIdx(i)}
                >
                  <span>{ch.title || `Ch ${i + 1}`}</span>
                  {ch.summary && <span className="chapterSummaryDot" title="RAG indexed">●</span>}
                  {chapters.length > 1 && (
                    <FaTrash
                      className="chapterDeleteIcon"
                      onClick={(e) => { e.stopPropagation(); handleRemoveChapter(i); }}
                    />
                  )}
                </div>
              ))}
              <button className="addChapterBtn" onClick={handleAddChapter}>
                <FaPlus /> Add
              </button>
            </div>

            {/* Chapter Editor */}
            <div className="writeChapterEditor">
              <div className="chapterEditorHeader">
                <input
                  className="chapterTitleInput"
                  placeholder="Chapter title..."
                  value={chapters[activeChapterIdx]?.title || ""}
                  onChange={(e) => handleChapterChange("title", e.target.value)}
                />
                <button
                  className="summarizeChapterBtn"
                  onClick={() => handleSummarizeChapter(activeChapterIdx)}
                  title="Generate a RAG summary for this chapter (helps the AI remember it)"
                >
                  <MdAutoAwesome /> Index for AI
                </button>
                {chapters[activeChapterIdx]?._id && (
                  <button className="summarizeChapterBtn" onClick={() => setShowHistory(true)} title="See and restore earlier versions of this chapter">
                    <MdHistory /> History
                  </button>
                )}
                {chapters[activeChapterIdx]?._id && (
                  <ReleaseScheduler
                    key={chapters[activeChapterIdx]._id}
                    bookId={bookId}
                    chapter={chapters[activeChapterIdx]}
                    flush={chapterSync.flush}
                    onSaved={saved => {
                      const next = chapters.map(chapter => (chapter._id === saved._id ? { ...chapter, version: saved.version, releaseAt: saved.releaseAt } : chapter));
                      chapterSync.trackSaved(next.filter(chapter => chapter._id === saved._id));
                      setChapters(next);
                    }}
                  />
                )}
                {aiRecaps !== null && viewerRole === "author" && <RecapSetting bookId={bookId} initial={aiRecaps} />}
                <CoAuthorsPanel bookId={bookId} isAuthor={viewerRole === "author"} collab={collab} onChange={setCoAuthors} />
              </div>
              {chapters[activeChapterIdx]?.summary && (
                <div className="chapterSummaryBar">
                  <strong>RAG Summary:</strong> {chapters[activeChapterIdx].summary}
                </div>
              )}
              <ReactQuill
                ref={quillRef}
                theme="snow"
                className="chapterContentInputQuill"
                placeholder="Start writing your story..."
                modules={EDITOR_MODULES}
                value={chapters[activeChapterIdx]?.content || ""}
                onChange={handleEditorContentChange}
              />
              <div className="smartLoreBar">
                <div className="smartLoreLabel"><MdAlternateEmail /> Smart Lore</div>
                <span>{detectedLore.length > 0 ? `${detectedLore.length} Codex ${detectedLore.length === 1 ? "entry" : "entries"} linked` : "Type @ to link Story Bible lore"}</span>
                <div className="smartLoreDetected">
                  {detectedLore.slice(0, 6).map(entry => <button key={`${entry.type}-${entry.label}`} title={entry.description || entry.type}>{entry.label}<small>{entry.type}</small></button>)}
                </div>
                {loreQuery !== null && (
                  <div className="smartLoreMenu">
                    {loreEntries.filter(entry => entry.label.toLowerCase().includes(loreQuery.toLowerCase())).slice(0, 7).map(entry => (
                      <button key={`${entry.type}-${entry.label}`} onMouseDown={event => { event.preventDefault(); insertLoreMention(entry); }}>
                        <strong>{entry.label}</strong><span>{entry.type} · {entry.description || "Story Bible entry"}</span>
                      </button>
                    ))}
                    {loreEntries.length === 0 && <p>Add Story Bible entries to use Smart Lore.</p>}
                  </div>
                )}
              </div>
              <div className="writeStats">
                <span>{wordCount} words</span>
                <span>~{readingTime} min read</span>
                <label className="writeGoal" title="Words written in this book today, against your daily goal">
                  <span>Today {writingGoal.written} / </span>
                  <input
                    type="number"
                    min={50}
                    max={20000}
                    step={50}
                    value={writingGoal.goal}
                    onChange={event => writingGoal.setGoal(event.target.value)}
                    aria-label="Daily word goal"
                  />
                  <span className="writeGoalBar" aria-hidden="true"><span style={{ width: `${writingGoal.progress * 100}%` }} /></span>
                  {writingGoal.progress >= 1 && <span className="writeGoalDone">Goal reached</span>}
                </label>
              </div>
            </div>

            {/* Publish Button */}
            <button className="publishBtn" onClick={handlePublish} disabled={publishing}>
              {publishing ? "Publishing..." : "Publish Story"}
            </button>
          </div>

          {/* Right: AI Assistant Panel */}
          <div className="writeAiSidebar">
            <h3 className="aiSidebarTitle">
              <FaMagic /> AI Assistant
            </h3>
            <p className="aiSidebarDesc">Let AI help you write better. Story Bible context is injected automatically.</p>

            <div className="aiActions">
              {/* ─── NEW: Primary Agentic Actions ─── */}
              <div className="aiActionsGroup">
                <span className="aiGroupLabel">🚀 Advanced AI Agent</span>
                <button
                  className="aiActionBtn aiActionPrimary"
                  onClick={() => setShowWritersRoom(true)}
                  disabled={aiLoading}
                >
                  <MdAutoAwesome style={{ marginRight: '6px' }} />
                  Writer's Room (3-Agent)
                </button>
                <button
                  className="aiActionBtn aiActionHighlight"
                  onClick={handleFleshItOut}
                  disabled={aiLoading}
                >
                  <MdBrush style={{ marginRight: '6px' }} />
                  Flesh It Out
                </button>
                <button
                  className="aiActionBtn aiActionHighlight"
                  onClick={handleGenerateVariations}
                  disabled={aiLoading || variationsLoading}
                >
                  <MdAccountTree style={{ marginRight: '6px' }} />
                  3 Variations
                </button>
                 <button
                   className="aiActionBtn aiActionHighlight"
                   onClick={handleAnalyzeNarrative}
                   disabled={analysisLoading}
                >
                   <FaChartLine style={{ marginRight: '6px' }} />
                   Analyze Pacing
                 </button>
                 <button
                   className="aiActionBtn aiActionHighlight"
                   onClick={handleAuditChapter}
                   disabled={auditLoading || !chapters[activeChapterIdx]?.content?.replace(/<[^>]+>/g, "").trim()}
                 >
                   <FaShieldAlt style={{ marginRight: '6px' }} />
                   {auditLoading ? "Auditing Chapter..." : "Continuity Audit"}
                 </button>
                 <button
                   className="aiActionBtn aiActionHighlight"
                   onClick={() => openCharacterChat(storyContext.characters?.[0]?.name || "")}
                 >
                   <FaComments style={{ marginRight: '6px' }} />
                   Chat with a Character
                 </button>
                 <button className="aiActionBtn aiActionHighlight" onClick={() => setShowBranches(true)} disabled={!currentPlainText.trim()}>
                   <FaCodeBranch style={{ marginRight: '6px' }} /> What If? Timelines
                 </button>
                 <button className="aiActionBtn aiActionHighlight" onClick={handleBetaRead} disabled={betaLoading || !currentPlainText.trim()}>
                   <MdGroups style={{ marginRight: '6px' }} /> Beta Reader Panel
                 </button>
                 <button className="aiActionBtn aiActionHighlight" onClick={handleRelationshipMap} disabled={relationshipLoading || (storyContext.characters || []).length < 2}>
                   <MdHub style={{ marginRight: '6px' }} /> Relationship Web
                 </button>
                 <button className="aiActionBtn aiActionHighlight" onClick={handleShowDontTell} disabled={showTellLoading || !currentPlainText.trim()}>
                   <MdHighlight style={{ marginRight: '6px' }} /> Show, Don't Tell
                 </button>
                 <button className="aiActionBtn aiActionHighlight" onClick={toggleFocusMode}>
                   <FaHeadphones style={{ marginRight: '6px' }} /> Immersive Focus
                 </button>
               </div>

              <div className="aiDivider" />

              {/* ─── EXISTING: Story Generator + Write Assist ─── */}
              <button
                className="aiActionBtn"
                style={{ background: 'var(--button-gradient)', color: 'white', border: 'none', padding: '14px', marginBottom: '5px' }}
                onClick={() => setShowStoryModal(true)}
              >
                <MdAutoFixHigh style={{ marginRight: '8px' }}/>
                Auto-Generate Full Story
              </button>

              <select className="toneSelector" value={tone} onChange={(e) => setTone(e.target.value)}>
                <option value="">Default Tone</option>
                <option value="dramatic">Dramatic</option>
                <option value="humorous">Humorous</option>
                <option value="romantic">Romantic</option>
                <option value="suspenseful">Suspenseful</option>
                <option value="poetic">Poetic</option>
                <option value="formal">Formal</option>
              </select>

              <button className="aiActionBtn" onClick={() => handleAiAction("continue")} disabled={aiLoading}>
                Continue Story
              </button>
              <button className="aiActionBtn" onClick={() => handleAiAction("improve")} disabled={aiLoading}>
                Improve Writing
              </button>
              <button className="aiActionBtn" onClick={() => handleAiAction("dialogue")} disabled={aiLoading}>
                Generate Dialogue
              </button>
              <button className="aiActionBtn" onClick={() => handleAiAction("describe-scene")} disabled={aiLoading}>
                Describe Scene
              </button>
              <button className="aiActionBtn" onClick={() => handleAiAction("plot-twist")} disabled={aiLoading}>
                Plot Twist!
              </button>
              <button className="aiActionBtn" onClick={() => handleAiSpecial("brainstorm")} disabled={aiLoading}>
                Brainstorm Ideas
              </button>
              <button className="aiActionBtn" onClick={() => handleAiSpecial("outline")} disabled={aiLoading}>
                Create Outline
              </button>
              <button className="aiActionBtn" onClick={() => handleAiSpecial("tone-shift")} disabled={aiLoading || !tone}>
                Tone Shift (requires tone)
              </button>
              <button className="aiActionBtn" onClick={() => handleAiAction("grammar")} disabled={aiLoading}>
                Fix Grammar
              </button>
            </div>

            {/* Existing AI Result Panel */}
            {showAiPanel && (
              <div className="aiResultPanel">
                {aiLoading ? (
                  <div className="aiLoadingPulse">
                    <div className="skeleton" style={{ height: "16px", marginBottom: "8px" }}></div>
                    <div className="skeleton" style={{ height: "16px", width: "80%", marginBottom: "8px" }}></div>
                    <div className="skeleton" style={{ height: "16px", width: "60%" }}></div>
                  </div>
                ) : (
                  <>
                    <p className="aiResultText">{aiResult}</p>
                    <div className="aiResultActions">
                      <button className="aiInsertBtn" onClick={insertAiResult}>Insert into Story</button>
                      <button className="aiDismissBtn" onClick={() => setShowAiPanel(false)}>Dismiss</button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ─── NEW: Variations Panel ─── */}
            {showVariations && (
              <div className="variationsPanel">
                <div className="variationsHeader">
                  <h4>Choose a Variation</h4>
                  <button className="variationsCloseBtn" onClick={() => setShowVariations(false)}>
                    <MdOutlineClose />
                  </button>
                </div>
                {variationsLoading ? (
                  <div className="aiLoadingPulse">
                    <div className="skeleton" style={{ height: "16px", marginBottom: "8px" }}></div>
                    <div className="skeleton" style={{ height: "16px", width: "80%", marginBottom: "8px" }}></div>
                    <div className="skeleton" style={{ height: "16px", width: "60%" }}></div>
                  </div>
                ) : (
                  <>
                    <div className="variationTabs">
                      {variations.map((v, i) => (
                        <button
                          key={i}
                          className={`variationTab ${activeVariation === i ? "active" : ""}`}
                          onClick={() => setActiveVariation(i)}
                        >
                          {v.style}
                        </button>
                      ))}
                    </div>
                    {variations[activeVariation] && (
                      <div className="variationContent">
                        <p>{variations[activeVariation].content}</p>
                        <button className="aiInsertBtn" onClick={() => insertVariation(activeVariation)}>
                          Insert This Version
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* ─── NEW: Narrative Analysis Panel ─── */}
             {showAnalysis && (
              <div className="analysisPanel">
                <div className="analysisHeader">
                  <h4><FaChartLine /> Narrative Analysis</h4>
                  <button className="variationsCloseBtn" onClick={() => setShowAnalysis(false)}>
                    <MdOutlineClose />
                  </button>
                </div>
                {analysisLoading ? (
                  <div className="aiLoadingPulse">
                    <div className="skeleton" style={{ height: "16px", marginBottom: "8px" }}></div>
                    <div className="skeleton" style={{ height: "16px", width: "80%" }}></div>
                  </div>
                ) : narrativeAnalysis ? (
                  <div className="analysisContent">
                    <div className="analysisScore">
                      <span className="scoreLabel">Overall Score</span>
                      <span className="scoreValue">{narrativeAnalysis.overallScore}/10</span>
                    </div>

                    {narrativeAnalysis.pacing && (
                      <div className="analysisSub">
                        <h5>Pacing</h5>
                        <p className="analysisText">{narrativeAnalysis.pacing.assessment}</p>
                        <div className="tensionBars">
                          {narrativeAnalysis.pacing.chapterPacing?.map((cp, i) => (
                            <div key={i} className="tensionBarRow">
                              <span className="tensionLabel">Ch {cp.chapter}</span>
                              <div className="tensionBarTrack">
                                <div
                                  className="tensionBarFill"
                                  style={{ width: `${(cp.tension / 10) * 100}%` }}
                                />
                              </div>
                              <span className="tensionTag">{cp.label}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {narrativeAnalysis.characterArcs?.length > 0 && (
                      <div className="analysisSub">
                        <h5>Character Arcs</h5>
                        <div className="characterArcList">
                          {narrativeAnalysis.characterArcs.map((ca, i) => (
                            <div key={i} className="characterArcItem">
                              <span className="arcName">{ca.name}</span>
                              <span className={`arcStatus arcStatus-${ca.status?.toLowerCase()}`}>{ca.status}</span>
                              <span className="arcNote">{ca.note}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="analysisSub">
                      <h5>Strengths</h5>
                      <ul className="analysisList good">{narrativeAnalysis.strengths?.map((s, i) => <li key={i}>{s}</li>)}</ul>
                    </div>
                    <div className="analysisSub">
                      <h5>Areas to Improve</h5>
                      <ul className="analysisList warn">{narrativeAnalysis.weaknesses?.map((w, i) => <li key={i}>{w}</li>)}</ul>
                    </div>

                     {narrativeAnalysis.nextChapterSuggestion && (
                       <div className="analysisSuggestion">
                         <strong>💡 Next Chapter Suggestion:</strong>
                         <p>{narrativeAnalysis.nextChapterSuggestion}</p>
                       </div>
                     )}
                   </div>
                 ) : null}
               </div>
             )}

             {/* ─── Continuity Audit Results ─── */}
             {showAudit && (
               <div className="auditPanel">
                 <div className="auditHeader">
                   <h4><FaShieldAlt /> Continuity Audit</h4>
                   <button className="variationsCloseBtn" onClick={() => setShowAudit(false)} aria-label="Close continuity audit">
                     <MdOutlineClose />
                   </button>
                 </div>
                 {auditLoading ? (
                   <div className="aiLoadingPulse">
                     <div className="skeleton" style={{ height: "16px", marginBottom: "8px" }}></div>
                     <div className="skeleton" style={{ height: "16px", width: "80%", marginBottom: "8px" }}></div>
                     <div className="skeleton" style={{ height: "54px" }}></div>
                   </div>
                 ) : auditResult ? (
                   <div className="auditContent">
                     <div className={`auditScore auditScore${auditResult.score >= 8 ? "Good" : auditResult.score >= 5 ? "Warning" : "Critical"}`}>
                       <span>{auditResult.score}/10</span>
                       <small>continuity score</small>
                     </div>
                     <p className="auditSummary">{auditResult.summary}</p>
                     {auditResult.issues?.length > 0 ? (
                       <div className="auditIssues">
                         {auditResult.issues.map((issue, i) => (
                           <article key={`${issue.type}-${i}`} className={`auditIssue auditIssue-${issue.severity || "suggestion"}`}>
                             <div className="auditIssueMeta">
                               <span>{(issue.type || "continuity note").replace(/_/g, " ")}</span>
                               <span className="auditSeverity">{issue.severity || "suggestion"}</span>
                             </div>
                             <p>{issue.description}</p>
                             {issue.quote && <blockquote>“{issue.quote}”</blockquote>}
                             {issue.fix && <div className="auditFix"><strong>Suggested fix</strong>{issue.fix}</div>}
                           </article>
                         ))}
                       </div>
                     ) : (
                       <div className="auditClear"><FaCheckCircle /> No continuity issues found.</div>
                     )}
                     <button className="auditRunAgainBtn" onClick={handleAuditChapter}>Run audit again</button>
                   </div>
                 ) : null}
               </div>
             )}

             {showTellPanel && (
               <div className="showTellPanel">
                 <div className="auditHeader">
                   <h4><MdHighlight /> Show, Don't Tell</h4>
                   <button className="variationsCloseBtn" onClick={() => setShowTellPanel(false)}><MdOutlineClose /></button>
                 </div>
                 {showTellLoading ? <div className="aiLoadingPulse"><div className="skeleton" style={{ height: 70 }} /></div> : (
                   <div className="showTellFindings">
                     {showTellFindings.length > 0 ? showTellFindings.map((finding, index) => (
                       <article className="showTellFinding" key={`${finding.original}-${index}`}>
                         <span>Telling sentence</span>
                         <blockquote>{finding.original}</blockquote>
                         <p>{finding.reason}</p>
                         <strong>Choose a more vivid version</strong>
                         {(finding.rewrites || []).map((rewrite, rewriteIndex) => (
                           <button key={rewriteIndex} onClick={() => applyShowTellRewrite(finding, rewrite)}>{rewrite}</button>
                         ))}
                       </article>
                     )) : <div className="auditClear"><FaCheckCircle /> The chapter is already showing effectively.</div>}
                   </div>
                 )}
               </div>
             )}
           </div>
          </div>
         </div>

       {showBranches && (
         <div className="modalOverlay" onClick={() => !branchLoading && setShowBranches(false)}>
           <div className="modalContent branchModal" onClick={event => event.stopPropagation()}>
             <div className="advancedModalHeader"><div><span>Branching timelines</span><h2><FaCodeBranch /> What If?</h2><p>Explore two choices without sacrificing your current draft.</p></div><button onClick={() => setShowBranches(false)}><MdOutlineClose /></button></div>
             {branches.length === 0 && !branchLoading && (
               <div className="branchPrompt">
                 <label>Where should the story diverge?</label>
                 <textarea className="modalInput" rows={3} value={branchPrompt} onChange={event => setBranchPrompt(event.target.value)} placeholder="e.g., What if Elara trusts the stranger instead of running?" />
                 <button className="modalSubmitBtn" onClick={handleBranchChapter}>Fork this chapter</button>
               </div>
             )}
             {branchLoading && <div className="advancedLoading"><FaCodeBranch /><strong>Splitting the timeline…</strong><span>Two story architects are following different choices.</span></div>}
             {branches.length > 0 && (
               <div className="branchGrid">
                 {branches.map((branch, index) => (
                   <article key={index}>
                     <span>Timeline {index === 0 ? "A" : "B"}</span><h3>{branch.label}</h3>
                     <div className="branchContent">{branch.content}</div>
                     {branch.consequences?.length > 0 && <ul>{branch.consequences.map((item, consequenceIndex) => <li key={consequenceIndex}>{item}</li>)}</ul>}
                     <button onClick={() => { insertIntoActiveChapter(branch.content); setShowBranches(false); }}>Merge into main story</button>
                   </article>
                 ))}
               </div>
             )}
           </div>
         </div>
       )}

       {showBetaReaders && (
         <div className="modalOverlay" onClick={() => !betaLoading && setShowBetaReaders(false)}>
           <div className="modalContent betaReaderModal" onClick={event => event.stopPropagation()}>
             <div className="advancedModalHeader"><div><span>Simulated audience panel</span><h2><MdGroups /> Beta Readers</h2><p>Three different reader instincts, one honest view of your chapter.</p></div><button onClick={() => setShowBetaReaders(false)}><MdOutlineClose /></button></div>
             {betaLoading ? <div className="advancedLoading"><MdGroups /><strong>Your readers are annotating…</strong></div> : (
               <div className="betaReaderGrid">
                 {betaReaders.map((reader, index) => (
                   <article key={`${reader.persona}-${index}`} className={`betaReaderCard betaReader-${index}`}>
                     <header><span>{index === 0 ? "💥" : index === 1 ? "💞" : "🔎"}</span><div><h3>{reader.persona}</h3><small>{reader.score}/10 response</small></div></header>
                     <blockquote>“{reader.verdict}”</blockquote>
                     {reader.loved?.length > 0 && <div><strong>Loved</strong>{reader.loved.map((item, itemIndex) => <p key={itemIndex}>+ {item}</p>)}</div>}
                     {reader.concerns?.length > 0 && <div><strong>Wanted more</strong>{reader.concerns.map((item, itemIndex) => <p key={itemIndex}>– {item}</p>)}</div>}
                     <footer><strong>Try next</strong><p>{reader.suggestion}</p></footer>
                   </article>
                 ))}
               </div>
             )}
           </div>
         </div>
       )}

       {showRelationships && (
         <div className="modalOverlay" onClick={() => !relationshipLoading && setShowRelationships(false)}>
           <div className="modalContent relationshipModal" onClick={event => event.stopPropagation()}>
             <div className="advancedModalHeader"><div><span>AI-updated character dynamics</span><h2><MdHub /> Relationship Web</h2><p>Trust, affection, and tension inferred from your chapters.</p></div><button onClick={() => setShowRelationships(false)}><MdOutlineClose /></button></div>
             {relationshipLoading ? <div className="advancedLoading"><MdHub /><strong>Mapping character dynamics…</strong></div> : relationshipData ? (
               <>
                 <RelationshipWeb data={relationshipData} />
                 <div className="relationshipLegend"><span className="trust">Trust</span><span className="affection">Affection</span><span className="tension">Tension</span><small>T / A / X labels use a 0–10 scale</small></div>
                 <div className="relationshipEvidence">{relationshipData.relationships?.map((relationship, index) => <div key={index}><strong>{relationship.source} → {relationship.target}: {relationship.label}</strong><p>{relationship.evidence}</p></div>)}</div>
               </>
             ) : null}
           </div>
         </div>
       )}

      {showCharacterChat && (
        <CharacterChatModal
          chatLoading={chatLoading}
          setShowCharacterChat={setShowCharacterChat}
          storyContext={storyContext}
          chatCharacter={chatCharacter}
          setChatCharacter={setChatCharacter}
          setChatHistory={setChatHistory}
          chatMessagesRef={chatMessagesRef}
          chatHistory={chatHistory}
          insertIntoActiveChapter={insertIntoActiveChapter}
          handleCharacterChat={handleCharacterChat}
          chatInput={chatInput}
          setChatInput={setChatInput}
          setShowContextPanel={setShowContextPanel}
        />
      )}

      {showWritersRoom && (
        <WritersRoomModal
          writersRoomStep={writersRoomStep}
          setShowWritersRoom={setShowWritersRoom}
          writersRoomInput={writersRoomInput}
          setWritersRoomInput={setWritersRoomInput}
          handleWritersRoom={handleWritersRoom}
          writersRoomResult={writersRoomResult}
          insertWritersRoomResult={insertWritersRoomResult}
          setWritersRoomStep={setWritersRoomStep}
        />
      )}

      {showHistory && chapters[activeChapterIdx]?._id && (
        <ChapterHistoryModal
          bookId={bookId}
          chapter={chapters[activeChapterIdx]}
          flush={chapterSync.flush}
          onRestored={restored => {
            const index = chapters.findIndex(chapter => chapter._id === restored._id);
            const next = chapters.map((chapter, i) => (i === index ? { ...chapter, ...restored } : chapter));
            chapterSync.trackSaved([next[index]]);
            setChapters(next);
          }}
          onClose={() => setShowHistory(false)}
        />
      )}

      {showStoryModal && (
        <StoryGeneratorModal
          isGeneratingStory={isGeneratingStory}
          setShowStoryModal={setShowStoryModal}
          handleGenerateStory={handleGenerateStory}
          storyForm={storyForm}
          setStoryForm={setStoryForm}
        />
      )}
    </>
  );
}
