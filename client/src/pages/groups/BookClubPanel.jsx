import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FaBookOpen, FaLock } from "react-icons/fa";
import API from "../../config/axios";
import "./BookClub.css";

const DAY = 86_400_000;
const dateInput = date => new Date(date).toISOString().slice(0, 10);
const shortDate = date => new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short" });

// Splits the book into sections of `perSection` chapters, one every `days` days.
const buildPlan = ({ chapterCount, perSection, days, start }) => {
  const sections = [];
  let startsAt = new Date(`${start}T09:00:00`);
  for (let from = 1; from <= chapterCount; from += perSection) {
    const to = Math.min(chapterCount, from + perSection - 1);
    const dueAt = new Date(startsAt.getTime() + days * DAY);
    sections.push({ fromChapter: from, toChapter: to, startsAt: startsAt.toISOString(), dueAt: dueAt.toISOString() });
    startsAt = dueAt;
  }
  return sections;
};

function SectionDiscussion({ groupId, section }) {
  const [posts, setPosts] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async before => {
    const res = await API.get(`/groups/${groupId}/club/sections/${section.index}/posts`, { params: before ? { before } : {} });
    setPosts(current => (before ? [...(current || []), ...res.data.posts] : res.data.posts));
    setHasMore(res.data.hasMore);
  }, [groupId, section.index]);
  useEffect(() => { load().catch(() => setError("Couldn't load this discussion.")); }, [load]);

  const send = async event => {
    event.preventDefault();
    try {
      const res = await API.post(`/groups/${groupId}/club/sections/${section.index}/posts`, { body });
      setPosts(current => [res.data, ...(current || [])]);
      setBody("");
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't post that.");
    }
  };

  return (
    <div className="clubThread">
      <form onSubmit={send}>
        <textarea value={body} onChange={event => setBody(event.target.value)} maxLength={2000} placeholder={`Thoughts on ${section.title}?`} aria-label={`Post about ${section.title}`} />
        <button type="submit" disabled={!body.trim()}>Post</button>
      </form>
      {error && <p className="clubHint" role="alert">{error}</p>}
      {posts?.length === 0 && <p className="clubHint">No posts yet. Start the conversation.</p>}
      <ul>
        {(posts || []).map(post => (
          <li key={post._id}><strong>{post.user?.username || "Member"}</strong><time dateTime={post.createdAt}>{shortDate(post.createdAt)}</time><p>{post.body}</p></li>
        ))}
      </ul>
      {hasMore && <button className="clubLink" onClick={() => load(posts[posts.length - 1].createdAt)}>Older posts</button>}
    </div>
  );
}

// The book-club tab of a channel: the reading plan, where everyone is, and
// a discussion per section that opens once you've read that far.
export default function BookClubPanel({ groupId }) {
  const navigate = useNavigate();
  const [club, setClub] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const [planning, setPlanning] = useState(false);
  const [form, setForm] = useState({ perSection: 3, days: 7, start: dateInput(Date.now()) });

  const load = useCallback(() => API.get(`/groups/${groupId}/club`).then(res => setClub(res.data)).catch(err => setError(err.response?.data?.message || "Couldn't load the club.")), [groupId]);
  useEffect(() => { load(); }, [load]);

  const savePlan = async () => {
    const sections = buildPlan({ chapterCount: club.book?.chapterCount || 1, perSection: Math.max(1, Number(form.perSection) || 1), days: Math.max(1, Number(form.days) || 7), start: form.start });
    try {
      await API.put(`/groups/${groupId}/club/schedule`, { sections });
      setPlanning(false);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't save the plan.");
    }
  };

  if (error) return <div className="clubCard clubHint" role="alert">{error}</div>;
  if (!club) return <div className="clubCard clubHint">Loading the club…</div>;

  const chapterCount = club.book?.chapterCount || 1;
  const maxAtChapter = Math.max(1, club.pace.finished, club.pace.notStarted, ...club.pace.byChapter.map(row => row.members));
  const current = club.sections.find(section => section.state === "current");
  const mine = club.myProgress;

  return (
    <div className="clubPanel">
      <section className="clubCard clubHero">
        <div>
          <small>Reading together</small>
          <h2>{club.book?.title}</h2>
          <p className="clubHint">
            {current ? `This stretch: ${current.title}, due ${shortDate(current.dueAt)}.` : club.sections.length ? "No section is running right now." : "No reading plan yet."}
            {" "}You're {mine ? (mine.completed ? "finished" : `on chapter ${mine.chapterIndex + 1} of ${chapterCount}`) : "not started yet"}.
          </p>
        </div>
        <button onClick={() => navigate(`/reader/${club.book?._id}`)}><FaBookOpen /> {mine ? "Keep reading" : "Start reading"}</button>
      </section>

      <section className="clubCard">
        <h3>Where everyone is</h3>
        <ol className="clubPace" aria-label="Members by chapter">
          {[
            ["Not started", club.pace.notStarted],
            ...Array.from({ length: chapterCount }, (_, i) => [`Ch ${i + 1}`, club.pace.byChapter.find(row => row.chapter === i + 1)?.members || 0]),
            ["Finished", club.pace.finished],
          ].map(([label, count]) => (
            <li key={label} title={`${count} members`}><span style={{ height: `${(count / maxAtChapter) * 100}%` }} /><small>{label}</small></li>
          ))}
        </ol>
      </section>

      <section className="clubCard">
        <div className="clubHead">
          <h3>Reading plan</h3>
          {club.isHost && <button className="clubLink" onClick={() => setPlanning(value => !value)}>{club.sections.length ? "Redo plan" : "Make a plan"}</button>}
        </div>
        {planning && (
          <div className="clubPlanner">
            <label>Chapters per section<input type="number" min="1" max={chapterCount} value={form.perSection} onChange={event => setForm({ ...form, perSection: event.target.value })} /></label>
            <label>Days per section<input type="number" min="1" max="60" value={form.days} onChange={event => setForm({ ...form, days: event.target.value })} /></label>
            <label>Start<input type="date" value={form.start} onChange={event => setForm({ ...form, start: event.target.value })} /></label>
            <button onClick={savePlan}>Save plan ({Math.ceil(chapterCount / Math.max(1, Number(form.perSection) || 1))} sections)</button>
          </div>
        )}
        {club.sections.length === 0 && !planning && <p className="clubHint">{club.isHost ? "Split the book into sections with due dates. Members get a reminder as each one starts." : "The host hasn't made a reading plan yet."}</p>}
        <ol className="clubSections">
          {club.sections.map(section => (
            <li key={section.index} className={`clubSection clubSection-${section.state}`}>
              <button className="clubSectionHead" onClick={() => section.unlocked && setOpen(value => (value === section.index ? null : section.index))} aria-expanded={open === section.index} disabled={!section.unlocked}>
                <span><strong>{section.title}</strong><small>{shortDate(section.startsAt)} – {shortDate(section.dueAt)}{section.state === "current" ? " · now" : ""}</small></span>
                <span className="clubSectionMeta">{section.unlocked ? `${section.posts} posts` : <><FaLock /> Read to ch. {section.toChapter} to open</>}</span>
              </button>
              {open === section.index && <SectionDiscussion groupId={groupId} section={section} />}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
