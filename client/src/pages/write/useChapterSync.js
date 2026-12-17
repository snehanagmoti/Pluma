import { useCallback, useEffect, useRef, useState } from "react";
import API from "../../config/axios";

const FIELDS = ["title", "content", "summary"];
const snapshot = chapter => Object.fromEntries(FIELDS.map(field => [field, chapter[field] ?? ""]));

// Saves each edited chapter on its own, a short while after typing stops.
//
// Every chapter carries the `version` the server last confirmed. A save sends
// that version back; if another tab or device saved first the server answers
// 409 with its copy, and the writer chooses which one to keep. Nothing is
// overwritten silently, and a save only sends the fields that changed.
// In live co-writing only one editor saves each chapter: `shouldSave` lets
// the caller skip chapters someone else is saving, and `onSaved` reports the
// new version so co-writers can be told.
export default function useChapterSync({ bookId, chapters, setChapters, enabled, delay = 1200, shouldSave = () => true, onSaved }) {
  const savedRef = useRef(new Map()); // chapter id -> last confirmed { title, content, summary }
  const inFlightRef = useRef(new Map()); // chapter id -> pending save promise
  const chaptersRef = useRef(chapters);
  const shouldSaveRef = useRef(shouldSave);
  const onSavedRef = useRef(onSaved);
  useEffect(() => { shouldSaveRef.current = shouldSave; onSavedRef.current = onSaved; });
  const conflictRef = useRef(null);
  const [status, setStatus] = useState("idle"); // idle | saving | saved | error
  const [conflict, setConflict] = useState(null); // { chapterId, title, server }

  useEffect(() => { chaptersRef.current = chapters; }, [chapters]);
  useEffect(() => { conflictRef.current = conflict; }, [conflict]);

  // Record the server's copy as the baseline (after loading or replacing).
  const markSaved = useCallback(list => {
    savedRef.current = new Map(list.filter(c => c._id).map(c => [String(c._id), snapshot(c)]));
  }, []);

  // Add chapters the server just created, without touching other baselines.
  const trackSaved = useCallback(list => {
    for (const chapter of list) if (chapter._id) savedRef.current.set(String(chapter._id), snapshot(chapter));
  }, []);

  const changedFields = chapter => {
    const saved = savedRef.current.get(String(chapter._id));
    if (!saved) return null;
    const diff = {};
    for (const field of FIELDS) if ((chapter[field] ?? "") !== saved[field]) diff[field] = chapter[field] ?? "";
    return Object.keys(diff).length ? diff : null;
  };

  const saveOne = useCallback(async chapter => {
    const id = String(chapter._id);
    const diff = changedFields(chapter);
    if (!diff) return;
    try {
      const res = await API.patch(`/books/${bookId}/chapters/${id}`, { ...diff, version: chapter.version });
      savedRef.current.set(id, { ...savedRef.current.get(id), ...diff });
      setChapters(current => current.map(c => (String(c._id) === id ? { ...c, version: res.data.version, wordCount: res.data.wordCount } : c)));
      onSavedRef.current?.(id, res.data.version);
    } catch (error) {
      if (error.response?.status === 409) {
        setConflict({ chapterId: id, title: chapter.title, server: error.response.data.chapter });
      }
      throw error;
    }
  }, [bookId, setChapters]);

  // Saves every changed chapter now. Resolves once they are all stored.
  const flush = useCallback(async () => {
    const pending = [];
    for (const chapter of chaptersRef.current) {
      if (!chapter._id) continue;
      const id = String(chapter._id);
      if (conflictRef.current?.chapterId === id || inFlightRef.current.has(id) || !changedFields(chapter) || !shouldSaveRef.current(chapter)) continue;
      const promise = saveOne(chapter).finally(() => inFlightRef.current.delete(id));
      inFlightRef.current.set(id, promise);
      pending.push(promise);
    }
    if (!pending.length) return true;
    setStatus("saving");
    const results = await Promise.allSettled(pending);
    const ok = results.every(result => result.status === "fulfilled");
    setStatus(ok ? "saved" : "error");
    return ok;
  }, [saveOne]);

  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setTimeout(() => { flush(); }, delay);
    return () => clearTimeout(timer);
  }, [chapters, enabled, delay, flush]);

  // Warn before closing the tab with unsaved chapter text.
  useEffect(() => {
    if (!enabled) return undefined;
    const onBeforeUnload = event => {
      const dirty = chaptersRef.current.some(chapter => chapter._id && changedFields(chapter));
      if (dirty) {
        flush();
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [enabled, flush]);

  // Conflict resolution: keep this tab's text (it will overwrite the other
  // copy on the next save) or take the copy that was saved elsewhere.
  const keepMine = useCallback(() => {
    if (!conflict) return;
    setChapters(current => current.map(c => (String(c._id) === conflict.chapterId ? { ...c, version: conflict.server.version } : c)));
    setConflict(null);
  }, [conflict, setChapters]);

  const takeTheirs = useCallback(() => {
    if (!conflict) return;
    const { server } = conflict;
    savedRef.current.set(conflict.chapterId, snapshot(server));
    setChapters(current => current.map(c => (String(c._id) === conflict.chapterId ? { ...c, ...snapshot(server), version: server.version } : c)));
    setConflict(null);
  }, [conflict, setChapters]);

  return { status, conflict, flush, markSaved, trackSaved, keepMine, takeTheirs };
}
