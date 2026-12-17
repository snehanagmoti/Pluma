import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { FaArrowLeft } from "react-icons/fa";
import Topbar from "../../components/topbar/Topbar";
import Sidebar from "../../components/sidebar/Sidebar";
import API from "../../config/axios";
import "./BookAnalytics.css";

const percent = value => `${Math.round(value * 100)}%`;
const number = value => new Intl.NumberFormat(undefined, { notation: "compact" }).format(value || 0);

// Writer analytics: how many people read a book, how far they get, and
// where they stop. Charts are plain HTML bars so they work without a
// chart library and read well with a screen reader.
export default function BookAnalytics() {
  const { bookId } = useParams();
  const navigate = useNavigate();
  const [book, setBook] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([API.get(`/books/${bookId}`), API.get(`/books/${bookId}/analytics`)])
      .then(([bookRes, analyticsRes]) => { if (active) { setBook(bookRes.data); setData(analyticsRes.data); } })
      .catch(err => { if (active) setError(err.response?.status === 403 ? "Only the author can see this book's analytics." : "Couldn't load analytics."); });
    return () => { active = false; };
  }, [bookId]);

  const maxReach = Math.max(1, ...(data?.chapters || []).map(chapter => chapter.reached));
  const maxViews = Math.max(1, ...(data?.daily || []).map(day => day.views));
  const maxGenre = Math.max(1, ...(data?.audienceGenres || []).map(genre => genre.readers));
  const worst = data?.chapters.reduce((top, chapter, i) => (
    i < data.chapters.length - 1 && chapter.reached >= 5 && chapter.dropOff > (top?.dropOff || 0) ? chapter : top
  ), null);

  return (
    <>
    <Topbar />
    <div className="analyticsPage">
      <Sidebar />
      <main className="analyticsMain">
        <button className="analyticsBack" onClick={() => navigate("/projects")}><FaArrowLeft /> My books</button>
        <header className="analyticsHero">
          <span>Analytics</span>
          <h1>{book?.title || "Your book"}</h1>
          {data && <p>Updated {new Date(data.generatedAt).toLocaleTimeString(undefined, { timeStyle: "short" })}. Numbers refresh every few minutes.</p>}
        </header>
        {error && <div className="analyticsState" role="alert">{error}</div>}
        {!data && !error && <div className="analyticsState">Loading analytics…</div>}
        {data && (
          <>
            <section className="analyticsTiles" aria-label="Totals">
              {[
                ["Views", number(data.totals.views)],
                ["Readers", number(data.totals.readers)],
                ["Finished", `${number(data.totals.completed)} (${percent(data.totals.completionRate)})`],
                ["Saved", number(data.totals.saves)],
                ["Likes", number(data.totals.likes)],
              ].map(([label, value]) => <div className="analyticsTile" key={label}><small>{label}</small><strong>{value}</strong></div>)}
            </section>

            <section className="analyticsCard">
              <h2>How far readers get</h2>
              <p className="analyticsHint">
                {worst ? `The biggest drop is after “${worst.title}”: ${percent(worst.dropOff)} of readers who reach it don't continue.` : "Bars show how many readers reached each chapter."}
              </p>
              <ol className="analyticsChapters">
                {data.chapters.map((chapter, i) => (
                  <li key={chapter._id}>
                    <span className="analyticsChapterName">{i + 1}. {chapter.title}{chapter.releaseAt && new Date(chapter.releaseAt) > new Date() ? " (scheduled)" : ""}</span>
                    <span className="analyticsBar"><span style={{ width: `${(chapter.reached / maxReach) * 100}%` }} /></span>
                    <span className="analyticsValue">{number(chapter.reached)} readers{i < data.chapters.length - 1 && chapter.reached ? ` · ${percent(chapter.dropOff)} stop` : ""}</span>
                  </li>
                ))}
              </ol>
            </section>

            <div className="analyticsRow">
              <section className="analyticsCard">
                <h2>Views, last 30 days</h2>
                <div className="analyticsDaily" role="img" aria-label={`${data.daily.reduce((sum, day) => sum + day.views, 0)} views in the last 30 days`}>
                  {data.daily.map(day => <span key={day.day} title={`${day.day}: ${day.views} views, ${day.readers} readers`} style={{ height: `${Math.max(2, (day.views / maxViews) * 100)}%` }} />)}
                </div>
              </section>
              <section className="analyticsCard">
                <h2>Your readers also like</h2>
                {data.audienceGenres.length ? (
                  <ul className="analyticsGenres">
                    {data.audienceGenres.map(genre => (
                      <li key={genre.genre}>
                        <span>{genre.genre}</span>
                        <span className="analyticsBar"><span style={{ width: `${(genre.readers / maxGenre) * 100}%` }} /></span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="analyticsHint">Shows up once readers start this book.</p>}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
    </>
  );
}
