import React, { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { FaArrowLeft, FaCheck, FaTimes, FaUndo } from "react-icons/fa";
import Topbar from "../../components/topbar/Topbar";
import Sidebar from "../../components/sidebar/Sidebar";
import API from "../../config/axios";
import { REACTION_LABELS } from "./reactions";
import "../analytics/BookAnalytics.css";
import "./Beta.css";

const message = err => err.response?.data?.message || "Something went wrong. Please try again.";

// The author's beta-reading dashboard: invite readers, see how far each got,
// where they reacted, and work through their comments.
export default function BetaFeedback() {
  const { bookId } = useParams();
  const navigate = useNavigate();
  const [book, setBook] = useState(null);
  const [readers, setReaders] = useState(null);
  const [limit, setLimit] = useState(100);
  const [summary, setSummary] = useState([]);
  const [comments, setComments] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState("open");
  const [username, setUsername] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadReaders = useCallback(() => API.get(`/books/${bookId}/beta/readers`).then(res => { setReaders(res.data.readers); setLimit(res.data.limit); }), [bookId]);
  const loadComments = useCallback(async (before) => {
    const res = await API.get(`/books/${bookId}/beta/comments`, { params: { status, ...(before && { before }) } });
    setComments(current => (before ? [...current, ...res.data.comments] : res.data.comments));
    setHasMore(res.data.hasMore);
  }, [bookId, status]);

  useEffect(() => {
    Promise.all([API.get(`/books/${bookId}`), loadReaders(), API.get(`/books/${bookId}/beta/summary`)])
      .then(([bookRes, , summaryRes]) => { setBook(bookRes.data); setSummary(summaryRes.data.chapters); })
      .catch(err => setError(err.response?.status === 403 ? "Only the author can manage beta readers." : message(err)));
  }, [bookId, loadReaders]);
  useEffect(() => { loadComments().catch(() => undefined); }, [loadComments]);

  const invite = async event => {
    event.preventDefault();
    setNotice("");
    try {
      await API.post(`/books/${bookId}/beta/readers`, { username: username.trim(), note });
      setNotice(`Invited ${username.trim()}. They'll see it in their notifications.`);
      setUsername("");
      await loadReaders();
    } catch (err) {
      setNotice(message(err));
    }
  };

  const remove = async reader => {
    if (!window.confirm(`Remove ${reader.user.username}? They will lose access to this book.`)) return;
    await API.delete(`/books/${bookId}/beta/readers/${reader.user._id}`);
    await loadReaders();
  };

  const setResolved = async (comment, resolved) => {
    await API.patch(`/books/${bookId}/beta/comments/${comment._id}`, { resolved });
    setComments(current => (status === "all" ? current.map(item => (item._id === comment._id ? { ...item, resolved } : item)) : current.filter(item => item._id !== comment._id)));
  };

  const chapterCount = book?.chapters?.length || 0;
  const maxReactions = Math.max(1, ...summary.map(chapter => Object.values(chapter.reactions).reduce((a, b) => a + b, 0)));

  return (
    <>
      <Topbar />
      <div className="analyticsPage">
        <Sidebar />
        <main className="analyticsMain">
          <button className="analyticsBack" onClick={() => navigate("/projects")}><FaArrowLeft /> My books</button>
          <header className="analyticsHero">
            <span>Beta readers</span>
            <h1>{book?.title || "Your book"}</h1>
            <p>Invited readers can read this book even while it's a private draft, and leave notes and reactions on each chapter. Only you see their feedback.</p>
          </header>
          {error && <div className="analyticsState" role="alert">{error}</div>}
          {!error && (
            <>
              <section className="analyticsCard">
                <h2>Invite a reader</h2>
                <form className="betaInvite" onSubmit={invite}>
                  <input value={username} onChange={event => setUsername(event.target.value)} placeholder="Their Pluma username" aria-label="Username" required maxLength={60} />
                  <input value={note} onChange={event => setNote(event.target.value)} placeholder="A note for them (optional)" aria-label="Note" maxLength={300} />
                  <button type="submit" disabled={!username.trim() || (readers?.length || 0) >= limit}>Invite</button>
                </form>
                {notice && <p className="analyticsHint" role="status">{notice}</p>}
                {readers === null ? <p className="analyticsHint">Loading readers…</p> : readers.length === 0 ? <p className="analyticsHint">No beta readers yet.</p> : (
                  <ul className="betaReaders">
                    {readers.map(reader => (
                      <li key={reader.user._id}>
                        <strong>{reader.user.username}</strong>
                        <span className={`betaStatus betaStatus-${reader.status}`}>{reader.status === "accepted" ? "Reading" : "Invited"}</span>
                        <span className="analyticsBar" title="How far they've read">
                          <span style={{ width: `${chapterCount && reader.progress ? ((reader.progress.chapterIndex + (reader.progress.completed ? 1 : 0)) / chapterCount) * 100 : 0}%` }} />
                        </span>
                        <span className="analyticsValue">
                          {reader.progress ? (reader.progress.completed ? "Finished" : `Chapter ${reader.progress.chapterIndex + 1}`) : "Not started"} · {reader.comments} notes
                        </span>
                        <button className="betaIconButton" onClick={() => remove(reader)} aria-label={`Remove ${reader.user.username}`}><FaTimes /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {summary.some(chapter => chapter.comments || Object.values(chapter.reactions).some(Boolean)) && (
                <section className="analyticsCard">
                  <h2>Reactions by chapter</h2>
                  <p className="analyticsHint">Where readers were hooked, and where they got confused or bored.</p>
                  <ol className="betaHeat">
                    {summary.map((chapter, i) => (
                      <li key={chapter._id}>
                        <span className="analyticsChapterName">{i + 1}. {chapter.title}</span>
                        <span className="betaStack" aria-label={Object.entries(chapter.reactions).map(([key, count]) => `${count} ${REACTION_LABELS[key].label}`).join(", ")}>
                          {Object.entries(chapter.reactions).map(([key, count]) => count > 0 && (
                            <span key={key} className={`betaSeg betaSeg-${key}`} style={{ width: `${(count / maxReactions) * 100}%` }} title={`${count} × ${REACTION_LABELS[key].label}`} />
                          ))}
                        </span>
                        <span className="analyticsValue">{chapter.open} open notes</span>
                      </li>
                    ))}
                  </ol>
                  <div className="betaLegend">{Object.entries(REACTION_LABELS).map(([key, { emoji, label }]) => <span key={key}><i className={`betaSeg-${key}`} />{emoji} {label}</span>)}</div>
                </section>
              )}

              <section className="analyticsCard">
                <div className="betaCommentsHead">
                  <h2>Notes from readers</h2>
                  <select value={status} onChange={event => setStatus(event.target.value)} aria-label="Show">
                    <option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option>
                  </select>
                </div>
                {comments.length === 0 ? <p className="analyticsHint">Nothing here yet.</p> : (
                  <ul className="betaComments">
                    {comments.map(comment => (
                      <li key={comment._id} className={comment.resolved ? "betaResolved" : ""}>
                        <div className="betaCommentMeta">
                          <strong>{comment.user?.username || "A reader"}</strong>
                          <span>on “{comment.chapter?.title || "a chapter"}”</span>
                          {comment.reaction && <span className="betaReactionTag">{REACTION_LABELS[comment.reaction].emoji} {REACTION_LABELS[comment.reaction].label}</span>}
                          <time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleDateString()}</time>
                        </div>
                        {comment.quote && <blockquote>{comment.quote}</blockquote>}
                        {comment.body && <p>{comment.body}</p>}
                        <button className="betaResolve" onClick={() => setResolved(comment, !comment.resolved)}>
                          {comment.resolved ? <><FaUndo /> Reopen</> : <><FaCheck /> Resolve</>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {hasMore && <button className="betaMore" onClick={() => loadComments(comments[comments.length - 1].createdAt)}>Load more</button>}
              </section>
            </>
          )}
        </main>
      </div>
    </>
  );
}
