import React, { useState } from "react";
import { MdSchedule } from "react-icons/md";
import API from "../../config/axios";

const toLocalInput = value => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

// Serialized publishing: keep a chapter hidden from readers until a chosen
// time. When it goes live, followers and readers who saved the book are
// notified.
export default function ReleaseScheduler({ bookId, chapter, flush, onSaved }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(toLocalInput(chapter.releaseAt));
  const [error, setError] = useState("");
  const scheduled = chapter.releaseAt && new Date(chapter.releaseAt) > new Date();

  const save = async releaseAt => {
    setError("");
    try {
      if ((await flush()) === false) throw new Error("unsaved");
      const res = await API.patch(`/books/${bookId}/chapters/${chapter._id}`, { releaseAt, version: chapter.version });
      onSaved(res.data);
      setOpen(false);
    } catch (err) {
      setError(err.response?.status === 409 ? "This chapter changed elsewhere. Reload it and try again." : "Couldn't save the release time.");
    }
  };

  return (
    <div className="releaseScheduler">
      <button className="summarizeChapterBtn" onClick={() => setOpen(current => !current)} aria-expanded={open} title="Release this chapter to readers at a later time">
        <MdSchedule /> {scheduled ? `Releases ${new Date(chapter.releaseAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "Schedule"}
      </button>
      {open && (
        <div className="releaseSchedulerPanel">
          <label>
            Release to readers at
            <input type="datetime-local" value={value} min={toLocalInput(new Date())} onChange={event => setValue(event.target.value)} />
          </label>
          <div className="releaseSchedulerActions">
            <button onClick={() => save(value ? new Date(value).toISOString() : null)} disabled={!value}>Schedule</button>
            {chapter.releaseAt && <button onClick={() => save(null)}>Release now</button>}
          </div>
          {error && <p role="alert">{error}</p>}
          <small>Readers see it at that time, and followers and readers who saved the book get notified.</small>
        </div>
      )}
    </div>
  );
}
