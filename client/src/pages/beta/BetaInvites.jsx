import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Topbar from "../../components/topbar/Topbar";
import Sidebar from "../../components/sidebar/Sidebar";
import BookCover from "../../components/bookCover/BookCover";
import API from "../../config/axios";
import "../analytics/BookAnalytics.css";
import "./Beta.css";

// Books the reader was invited to beta read.
export default function BetaInvites() {
  const navigate = useNavigate();
  const [invites, setInvites] = useState(null);
  const [error, setError] = useState("");

  const load = () => API.get("/beta/invites").then(res => setInvites(res.data.invites)).catch(() => setError("Couldn't load your invites."));
  useEffect(() => { load(); }, []);

  const accept = async invite => {
    await API.post(`/beta/invites/${invite.book._id}/accept`);
    navigate(`/reader/${invite.book._id}`);
  };
  const decline = async invite => {
    const me = JSON.parse(localStorage.getItem("user") || "null");
    if (!me?._id) return;
    await API.delete(`/books/${invite.book._id}/beta/readers/${me._id}`);
    load();
  };

  return (
    <>
      <Topbar />
      <div className="analyticsPage">
        <Sidebar />
        <main className="analyticsMain">
          <header className="analyticsHero">
            <span>Beta reading</span>
            <h1>Books shared with you early</h1>
            <p>Authors invite you to read before a book is public. Your notes and reactions go only to the author.</p>
          </header>
          {error && <div className="analyticsState" role="alert">{error}</div>}
          {invites === null && !error && <div className="analyticsState">Loading…</div>}
          {invites?.length === 0 && <div className="analyticsState">No invites yet. When an author invites you, it shows up here and in your notifications.</div>}
          <ul className="betaInviteList">
            {(invites || []).map(invite => (
              <li key={invite.book._id} className="analyticsCard">
                <div className="betaCover"><BookCover book={invite.book} size="small" /></div>
                <div>
                  <h2>{invite.book.title}</h2>
                  <p className="analyticsHint">by {invite.book.authorName || "an author"} · {invite.book.chapterCount || 0} chapters</p>
                  {invite.note && <blockquote className="betaNote">{invite.note}</blockquote>}
                  <div className="betaActions">
                    {invite.status === "accepted"
                      ? <button onClick={() => navigate(`/reader/${invite.book._id}`)}>Continue reading</button>
                      : <><button onClick={() => accept(invite)}>Accept and start reading</button><button className="betaSecondary" onClick={() => decline(invite)}>Decline</button></>}
                    {invite.status === "accepted" && <button className="betaSecondary" onClick={() => decline(invite)}>Leave</button>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </main>
      </div>
    </>
  );
}
