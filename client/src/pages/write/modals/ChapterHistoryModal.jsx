import React, { useEffect, useState } from "react";
import { MdHistory, MdOutlineClose } from "react-icons/md";
import API from "../../../config/axios";
import SafeRichText from "../../../components/safeRichText/SafeRichText";

const formatTime = value => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

// Earlier versions of one chapter: browse, preview, restore. Restoring keeps
// the current text as a new revision, so it can be undone from here too.
export default function ChapterHistoryModal({ bookId, chapter, flush, onRestored, onClose }) {
  const [revisions, setRevisions] = useState(null);
  const [selected, setSelected] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(false);
  const base = `/books/${bookId}/chapters/${chapter._id}/revisions`;

  useEffect(() => {
    let active = true;
    API.get(base)
      .then(res => { if (active) setRevisions(res.data.revisions); })
      .catch(() => { if (active) setError("Couldn't load this chapter's history."); });
    return () => { active = false; };
  }, [base]);

  useEffect(() => {
    if (!selected) return undefined;
    let active = true;
    setPreview(null);
    API.get(`${base}/${selected}`)
      .then(res => { if (active) setPreview(res.data); })
      .catch(() => { if (active) setError("Couldn't load that version."); });
    return () => { active = false; };
  }, [base, selected]);

  const restore = async () => {
    setRestoring(true);
    setError("");
    try {
      // Save any unsaved typing first, so it lands in history too.
      const saved = await flush();
      if (saved === false) throw new Error("unsaved");
      const res = await API.post(`${base}/${selected}/restore`, { version: chapter.version });
      onRestored(res.data);
      onClose();
    } catch (err) {
      setError(err.response?.status === 409
        ? "This chapter changed on another device. Close this, reload the chapter, and try again."
        : "Couldn't restore that version. Your current text is unchanged.");
    }
    setRestoring(false);
  };

  return (
    <div className="modalOverlay" onClick={() => !restoring && onClose()}>
      <div className="modalContent chapterHistoryModal" role="dialog" aria-modal="true" aria-labelledby="chapterHistoryTitle" onClick={event => event.stopPropagation()}>
        <div className="chapterHistoryHeader">
          <h2 className="modalTitle" id="chapterHistoryTitle"><MdHistory /> History of “{chapter.title || "Untitled chapter"}”</h2>
          <button className="characterChatClose" onClick={onClose} aria-label="Close history"><MdOutlineClose /></button>
        </div>
        {error && <p className="chapterHistoryError" role="alert">{error}</p>}
        <div className="chapterHistoryBody">
          <ul className="chapterHistoryList" aria-label="Saved versions">
            {revisions === null && !error && <li className="chapterHistoryEmpty">Loading…</li>}
            {revisions?.length === 0 && <li className="chapterHistoryEmpty">No earlier versions yet. A version is kept every 10 minutes while you write.</li>}
            {revisions?.map(revision => (
              <li key={revision._id}>
                <button className={selected === revision._id ? "active" : ""} aria-pressed={selected === revision._id} onClick={() => setSelected(revision._id)}>
                  <strong>{formatTime(revision.createdAt)}</strong>
                  <span>{revision.wordCount} words{revision.reason === "restore" ? " · before a restore" : ""}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="chapterHistoryPreview">
            {!selected && <p className="chapterHistoryEmpty">Pick a version to preview it.</p>}
            {selected && !preview && <p className="chapterHistoryEmpty">Loading…</p>}
            {preview && (
              <>
                <h3>{preview.title}</h3>
                <SafeRichText html={preview.content} className="chapterHistoryText" />
              </>
            )}
          </div>
        </div>
        <div className="aiResultActions">
          <button className="aiInsertBtn" onClick={restore} disabled={!preview || restoring}>{restoring ? "Restoring…" : "Restore this version"}</button>
          <button className="aiDismissBtn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
