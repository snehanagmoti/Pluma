import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FaFire, FaBookOpen, FaMedal, FaFlag } from "react-icons/fa";
import Topbar from "../../components/topbar/Topbar";
import Sidebar from "../../components/sidebar/Sidebar";
import BookCover from "../../components/bookCover/BookCover";
import API from "../../config/axios";
import "./ReadingStats.css";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const thisYear = new Date().getFullYear();

// Reading goal, streak, badges and the "year in books" recap.
export default function ReadingStats() {
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [goalInput, setGoalInput] = useState("");
  const [savingGoal, setSavingGoal] = useState(false);

  useEffect(() => {
    let active = true;
    setData(null);
    API.get("/reading/stats/summary", { params: { year, tzOffset: new Date().getTimezoneOffset() } })
      .then(res => { if (active) { setData(res.data); setGoalInput(res.data.goal || ""); } })
      .catch(() => { if (active) setError("Couldn't load your reading stats."); });
    return () => { active = false; };
  }, [year]);

  const saveGoal = async event => {
    event.preventDefault();
    setSavingGoal(true);
    try {
      const res = await API.put("/reading/stats/goal", { books: Number(goalInput) });
      setData(current => ({ ...current, goal: res.data.goal }));
    } catch {
      setError("Goals must be between 1 and 1000 books.");
    }
    setSavingGoal(false);
  };

  const recap = data?.recap;
  const maxMonth = Math.max(1, ...(recap?.months || []));
  const goalProgress = data?.goal ? Math.min(1, data.finished / data.goal) : 0;

  return (
    <>
      <Topbar />
      <div className="statsPage">
        <Sidebar />
        <main className="statsMain">
          <header className="statsHero">
            <div>
              <span>Your reading</span>
              <h1>{year === thisYear ? "This year in books" : `${year} in books`}</h1>
            </div>
            <label className="statsYear">
              Year
              <select value={year} onChange={event => setYear(Number(event.target.value))}>
                {Array.from({ length: 6 }, (_, i) => thisYear - i).map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
          </header>
          {error && <div className="statsState" role="alert">{error}</div>}
          {!data && !error && <div className="statsState">Loading…</div>}
          {data && (
            <>
              <section className="statsTiles">
                <div className="statsTile"><FaBookOpen /><strong>{data.finished}</strong><small>books finished</small></div>
                <div className="statsTile"><FaFire /><strong>{data.streak}</strong><small>day streak (best {data.longestStreak})</small></div>
                <div className="statsTile"><FaFlag /><strong>{recap.pages.toLocaleString()}</strong><small>pages read</small></div>
              </section>

              <section className="statsCard">
                <h2>Reading goal</h2>
                {year === thisYear ? (
                  <form className="statsGoal" onSubmit={saveGoal}>
                    <label>
                      Books to read in {thisYear}
                      <input type="number" min={1} max={1000} value={goalInput} onChange={event => setGoalInput(event.target.value)} required />
                    </label>
                    <button disabled={savingGoal || !goalInput}>{data.goal ? "Update goal" : "Set goal"}</button>
                  </form>
                ) : null}
                {data.goal ? (
                  <>
                    <div className="statsGoalBar" role="progressbar" aria-valuemin={0} aria-valuemax={data.goal} aria-valuenow={data.finished} aria-label="Reading goal progress">
                      <span style={{ width: `${goalProgress * 100}%` }} />
                    </div>
                    <p className="statsHint">{data.finished >= data.goal ? `Goal reached: ${data.finished} of ${data.goal} books.` : `${data.finished} of ${data.goal} books, ${data.goal - data.finished} to go.`}</p>
                  </>
                ) : <p className="statsHint">{year === thisYear ? "Set a goal to track it here." : "No goal was set for this year."}</p>}
              </section>

              <section className="statsCard">
                <h2>Badges</h2>
                <ul className="statsBadges">
                  {data.badges.map(badge => (
                    <li key={badge.id} className={badge.earned ? "earned" : ""}>
                      <FaMedal aria-hidden="true" />
                      <span>{badge.label}</span>
                      <small>{badge.earned ? "Earned" : "Not yet"}</small>
                    </li>
                  ))}
                </ul>
              </section>

              <div className="statsRow">
                <section className="statsCard">
                  <h2>Books per month</h2>
                  <div className="statsMonths">
                    {recap.months.map((count, i) => (
                      <div key={MONTHS[i]} title={`${MONTHS[i]}: ${count} books`}>
                        <span className="statsMonthBar" style={{ height: `${(count / maxMonth) * 100}%` }} />
                        <small>{MONTHS[i]}</small>
                      </div>
                    ))}
                  </div>
                </section>
                <section className="statsCard">
                  <h2>Favourites</h2>
                  {recap.topGenres.length ? (
                    <>
                      <p className="statsHint">Genres</p>
                      <div className="statsChips">{recap.topGenres.map(g => <span key={g.name}>{g.name} · {g.count}</span>)}</div>
                      <p className="statsHint">Authors</p>
                      <div className="statsChips">{recap.topAuthors.map(a => <span key={a.name}>{a.name} · {a.count}</span>)}</div>
                    </>
                  ) : <p className="statsHint">Finish a book to see your favourites.</p>}
                </section>
              </div>

              {recap.books.length > 0 && (
                <section className="statsCard">
                  <h2>Finished in {year}</h2>
                  <ul className="statsShelf">
                    {recap.books.map(book => (
                      <li key={book._id}>
                        <Link to={`/book/${book._id}`}>
                          <BookCover book={book} size="small" alt="" />
                          <span>{book.title}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </>
  );
}
