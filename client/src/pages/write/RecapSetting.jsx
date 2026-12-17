import React, { useState } from "react";
import { MdAutoStories } from "react-icons/md";
import API from "../../config/axios";

// Author switch for AI "Previously on…" recaps shown to readers. Off, readers
// still get recaps assembled from chapter summaries; on, an AI-written recap
// is generated once per chapter with the author's AI settings.
export default function RecapSetting({ bookId, initial }) {
  const [enabled, setEnabled] = useState(Boolean(initial));
  const [saving, setSaving] = useState(false);

  const toggle = async () => {
    const next = !enabled;
    setEnabled(next);
    setSaving(true);
    try {
      await API.put(`/books/${bookId}`, { aiRecaps: next });
    } catch {
      setEnabled(!next);
    }
    setSaving(false);
  };

  return (
    <label className="summarizeChapterBtn" title="Readers see a short 'Previously on…' recap before each chapter. With this on, it's written by AI using your AI settings, once per chapter.">
      <input type="checkbox" checked={enabled} onChange={toggle} disabled={saving} /> <MdAutoStories /> AI recaps
    </label>
  );
}
