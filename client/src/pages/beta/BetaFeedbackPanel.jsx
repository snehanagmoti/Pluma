import React, { useEffect, useState } from "react";
import { FaTimes } from "react-icons/fa";
import API from "../../config/axios";
import { REACTION_LABELS } from "./reactions";
import "./Beta.css";

// Shown under each chapter for beta readers: a quick reaction plus an
// optional note, anchored to any passage they had selected.
export default function BetaFeedbackPanel({ bookId, chapterId, containerRef }) {
  const [reaction, setReaction] = useState(null);
  const [body, setBody] = useState("");
  const [quote, setQuote] = useState("");
  const [state, setState] = useState("idle");

  useEffect(() => { setReaction(null); setBody(""); setQuote(""); setState("idle"); }, [chapterId]);

  // Remember the last passage selected inside the chapter text.
  useEffect(() => {
    const onSelect = () => {
      const selection = window.getSelection();
      const text = selection?.toString().trim();
      if (text && containerRef.current?.contains(selection.anchorNode)) setQuote(text.slice(0, 500));
    };
    document.addEventListener("selectionchange", onSelect);
    return () => document.removeEventListener("selectionchange", onSelect);
  }, [containerRef]);

  const send = async event => {
    event.preventDefault();
    setState("sending");
    try {
      await API.post(`/books/${bookId}/beta/comments`, { chapterId, reaction, body, quote });
      setBody("");
      setQuote("");
      setReaction(null);
      setState("sent");
    } catch {
      setState("error");
    }
  };

  return (
    <form className="betaFeedbackPanel" onSubmit={send} onClick={event => event.stopPropagation()}>
      <h2>Beta feedback for this chapter</h2>
      <p>Only the author sees this. Select a passage first to quote it.</p>
      <div className="betaReactions" role="group" aria-label="Reaction">
        {Object.entries(REACTION_LABELS).map(([key, { emoji, label }]) => (
          <button type="button" key={key} aria-pressed={reaction === key} onClick={() => setReaction(value => (value === key ? null : key))}>{emoji} {label}</button>
        ))}
      </div>
      {quote && <div className="betaQuote"><span>“{quote}”</span><button type="button" onClick={() => setQuote("")} aria-label="Remove quote"><FaTimes /></button></div>}
      <textarea value={body} onChange={event => setBody(event.target.value)} maxLength={2000} placeholder="What worked? What didn't? (optional)" aria-label="Your note" />
      <button className="betaSend" type="submit" disabled={state === "sending" || (!reaction && !body.trim())}>{state === "sending" ? "Sending…" : "Send to author"}</button>
      {state === "sent" && <p role="status">Thanks! Sent to the author.</p>}
      {state === "error" && <p role="alert">Couldn't send that. Please try again.</p>}
    </form>
  );
}
