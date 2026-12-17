import React, { useEffect, useState } from "react";
import { MdGroup, MdClose } from "react-icons/md";
import API from "../../config/axios";

// Co-author list for the author (add by username, remove), and a "writing
// with" strip for everyone while a live session is on.
export default function CoAuthorsPanel({ bookId, isAuthor, collab, onChange }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [username, setUsername] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!open || !isAuthor) return;
    API.get(`/books/${bookId}/coauthors`).then(res => setList(res.data.coAuthors)).catch(() => setList([]));
  }, [open, isAuthor, bookId]);

  const add = async event => {
    event.preventDefault();
    setMessage("");
    try {
      const res = await API.post(`/books/${bookId}/coauthors`, { username: username.trim() });
      const next = [...(list || []), res.data.user];
      setList(next);
      onChange?.(next.map(user => user._id));
      setUsername("");
      setMessage(`${res.data.user.username} can now write with you.`);
    } catch (err) {
      setMessage(err.response?.data?.message || "Couldn't add them.");
    }
  };

  const remove = async user => {
    await API.delete(`/books/${bookId}/coauthors/${user._id}`);
    const next = (list || []).filter(item => item._id !== user._id);
    setList(next);
    onChange?.(next.map(item => item._id));
  };

  return (
    <div className="coAuthors">
      {collab.active && (
        <span className="coAuthorsLive" role="status">
          <i aria-hidden="true" />
          {collab.peers.length ? `Writing live with ${collab.peers.join(", ")}` : "Live: co-authors who open this chapter will see your edits instantly"}
          {!collab.ready && " · getting the latest text…"}
        </span>
      )}
      {isAuthor && <button className="summarizeChapterBtn" onClick={() => setOpen(value => !value)} aria-expanded={open}><MdGroup /> Co-authors</button>}
      {open && (
        <div className="coAuthorsPopover" role="dialog" aria-label="Co-authors">
          <p>Co-authors can edit chapters with you, live. They can't delete the book or change who can see it.</p>
          <form onSubmit={add}>
            <input value={username} onChange={event => setUsername(event.target.value)} placeholder="Username" aria-label="Co-author username" />
            <button type="submit" disabled={!username.trim()}>Add</button>
          </form>
          {message && <small role="status">{message}</small>}
          <ul>
            {(list || []).map(user => (
              <li key={user._id}>{user.username}<button onClick={() => remove(user)} aria-label={`Remove ${user.username}`}><MdClose /></button></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
