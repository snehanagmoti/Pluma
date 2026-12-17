import React, { useEffect, useState } from "react";
import API from "../../config/axios";

// "Previously on…" card above a chapter. Collapsed by default for readers
// reading straight through; opened automatically after a long break.
export default function ChapterRecap({ bookId, chapterId, lastReadAt }) {
  const [recap, setRecap] = useState(null);
  const awayDays = lastReadAt ? (Date.now() - new Date(lastReadAt).getTime()) / 86_400_000 : 0;
  const [open, setOpen] = useState(awayDays >= 3);

  useEffect(() => {
    let active = true;
    setRecap(null);
    API.get(`/books/${bookId}/chapters/${chapterId}/recap`)
      .then(res => { if (active) setRecap(res.data.recap); })
      .catch(() => undefined); // a recap is a nicety; reading goes on without it
    return () => { active = false; };
  }, [bookId, chapterId]);

  if (!recap) return null;
  return (
    <details className="readerRecap" open={open} onToggle={event => setOpen(event.currentTarget.open)} onClick={event => event.stopPropagation()}>
      <summary>Previously…</summary>
      {recap.text.split(/\n{2,}/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      {recap.method === "ai" && <small>AI-written recap of the chapters so far.</small>}
    </details>
  );
}
