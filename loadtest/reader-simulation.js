// Simulated readers for Pluma (k6). Each virtual user is a seeded reader who
// signs in once, then repeats realistic sessions: open the home feed, log
// what they were shown, open a book, read a few chapters (saving progress
// as they go), sometimes save or like it, search the catalog, and check
// notifications and their reading stats. Think time between steps keeps
// the request mix close to real use.
//
// Local:  k6 run loadtest/reader-simulation.js
// Cloud:  k6 run -e BASE_URL=https://pluma.onrender.com -e PROFILE=cloud loadtest/reader-simulation.js
//
// Readers come from `npm run seed:scale` (seed_<n>@seed.pluma.test). Locally,
// start the API with AUTH_RATE_LIMIT_PER_IP raised so one machine can sign in
// as many readers (see README "Reader simulation").
import http from "k6/http";
import { check, group, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import exec from "k6/execution";

const BASE = __ENV.BASE_URL || "http://localhost:5000";
const SEED_USERS = Number(__ENV.SEED_USERS || 20000);
const PASSWORD = __ENV.SEED_USER_PASSWORD || "seed-password-123";
const PROFILE = __ENV.PROFILE || "local";

// local: a large simulation against the laptop. cloud: sized for free tiers
// (one small instance, a shared database), so it measures without abusing them.
const PROFILES = {
  local: { peak: Number(__ENV.PEAK_VUS || 1000), ramp: __ENV.RAMP || "2m", hold: __ENV.HOLD || "5m", think: 1 },
  cloud: { peak: Number(__ENV.PEAK_VUS || 60), ramp: "1m", hold: "3m", think: 2 },
  smoke: { peak: 5, ramp: "10s", hold: "20s", think: 0.5 },
};
const profile = PROFILES[PROFILE] || PROFILES.local;

export const options = {
  scenarios: {
    readers: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: profile.ramp, target: profile.peak },
        { duration: profile.hold, target: profile.peak },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{step:feed}": ["p(95)<1500"],
    "http_req_duration{step:book}": ["p(95)<800"],
    "http_req_duration{step:chapter}": ["p(95)<800"],
    "http_req_duration{step:progress}": ["p(95)<800"],
    checks: ["rate>0.99"],
    shed_rate: ["rate<0.05"],
  },
  setupTimeout: "10m",
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
};

// A 503 from load shedding is the server protecting itself, not a failure:
// the client waits Retry-After and tries once more (as the web app would).
// shed_rate tracks how often that happened.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }, 409, 503));
const shedRate = new Rate("shed_rate");
const withRetry = send => {
  let res = send();
  shedRate.add(res.status === 503);
  if (res.status === 503) {
    sleep(Number(res.headers["Retry-After"]) || 2);
    res = send();
    shedRate.add(res.status === 503);
  }
  return res;
};
const get = (url, params) => withRetry(() => http.get(url, params));
const post = (url, body, params) => withRetry(() => http.post(url, body, params));
const put = (url, body, params) => withRetry(() => http.put(url, body, params));

const chaptersRead = new Counter("chapters_read");
const degradedFeeds = new Counter("degraded_feeds");
const booksFinished = new Counter("books_finished");
const sessionLength = new Trend("session_duration_ms", true);

const json = (token, step) => ({
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  tags: { step },
});
const pause = scale => sleep(profile.think * scale * (0.5 + Math.random()));
const pick = list => list[Math.floor(Math.random() * list.length)];

// Sign-ins happen once, in setup(), and virtual users share the sessions:
// readers stay signed in for weeks, so a realistic test is mostly reading,
// not logging in. A deployed site allows only a few sign-ins per IP per 15
// minutes (brute-force protection), so the cloud profile uses 25 accounts.
const LOGINS = Number(__ENV.LOGINS || (PROFILE === "cloud" ? 25 : profile.peak));

export function setup() {
  const tokens = [];
  for (let i = 0; i < LOGINS; i += 1) {
    const n = (i * 7919) % SEED_USERS;
    const res = http.post(`${BASE}/api/auth/login`, JSON.stringify({ email: `seed_${n}@seed.pluma.test`, password: PASSWORD }), {
      headers: { "Content-Type": "application/json", "X-Auth-Mode": "bearer" },
      tags: { step: "login" },
      // Fresh cookie jar per sign-in: the simulation authenticates with bearer
      // tokens, and a leftover session cookie would (rightly) make the CSRF
      // guard ask for an Origin header.
      jar: new http.CookieJar(),
    });
    check(res, { "signed in": r => r.status === 200 && !!r.json("token") });
    if (res.status === 200) tokens.push(res.json("token"));
    else if (i < 3) console.warn(`sign-in for seed_${n} failed: HTTP ${res.status} ${String(res.body).slice(0, 120)}`);
  }
  if (!tokens.length) throw new Error("No simulated reader could sign in; seed readers first (npm run seed:scale).");
  return { tokens };
}

export default function readerSession(data) {
  const token = data.tokens[(exec.vu.idInTest - 1) % data.tokens.length];
  const started = Date.now();
  let books = [];

  group("home feed", () => {
    const feed = get(`${BASE}/api/recommendations?limit=24`, json(token, "feed"));
    check(feed, { "feed ok": r => r.status === 200 });
    if (feed.status !== 200) return;
    const body = feed.json();
    if (body.degraded) degradedFeeds.add(1);
    books = (body.books || []).filter(book => book._id);
    if (books.length && body.variant) {
      const items = books.map(book => book.canonicalId || `pluma:${book._id}`);
      const logged = post(`${BASE}/api/recommendations/impressions`, JSON.stringify({ variant: body.variant, items }), json(token, "impressions"));
      check(logged, { "impressions accepted": r => r.status === 202 });
    }
  });
  pause(2);

  if (Math.random() < 0.3) {
    group("browse catalog", () => {
      const page = 1 + Math.floor(Math.random() * 10);
      const res = get(`${BASE}/api/books/all?page=${page}&limit=24&sort=${pick(["trending", "new"])}`, json(token, "catalog"));
      check(res, { "catalog ok": r => r.status === 200 });
      if (res.status === 200 && Math.random() < 0.5) books = (res.json() || books).filter(book => book._id);
    });
    pause(2);
  }

  // Classics from Open Library open on another page; readers here open Pluma books.
  books = books.filter(book => /^[a-f\d]{24}$/i.test(String(book._id)));
  if (!books.length) return;
  const chosen = pick(books.slice(0, 8));

  group("read a book", () => {
    const book = get(`${BASE}/api/books/${chosen._id}`, json(token, "book"));
    check(book, { "book ok": r => r.status === 200 });
    if (book.status !== 200) return;
    const chapters = book.json("chapters") || [];
    const progress = get(`${BASE}/api/reading/${chosen._id}`, json(token, "progress-read"));
    check(progress, { "progress ok": r => r.status === 200 });
    let at = Math.min(progress.json("progress.chapterIndex") || 0, Math.max(0, chapters.length - 1));
    pause(3);

    // Most sessions read one or two chapters; some readers binge.
    const toRead = Math.random() < 0.15 ? chapters.length : 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < toRead && at < chapters.length; i += 1, at += 1) {
      const chapter = get(`${BASE}/api/books/${chosen._id}/chapters/${chapters[at]._id}`, json(token, "chapter"));
      check(chapter, { "chapter ok": r => r.status === 200 });
      chaptersRead.add(1);
      pause(4);
      const last = at === chapters.length - 1;
      const saved = put(`${BASE}/api/reading/${chosen._id}`, JSON.stringify({ chapterIndex: at, scrollPercent: 100, completed: last, tzOffset: -330 }), json(token, "progress"));
      check(saved, { "progress saved": r => r.status === 200 });
      if (last) booksFinished.add(1);
    }

    if (Math.random() < 0.2) {
      const shelf = post(`${BASE}/api/library`, JSON.stringify({ bookId: chosen._id }), json(token, "save"));
      check(shelf, { "saved to library": r => r.status === 201 || r.status === 200 || r.status === 409 });
    }
    if (Math.random() < 0.1) {
      const like = put(`${BASE}/api/books/${chosen._id}/like`, null, json(token, "like"));
      check(like, { "liked": r => r.status === 200 });
    }
  });
  pause(2);

  if (Math.random() < 0.25) {
    group("account", () => {
      check(get(`${BASE}/api/notifications`, json(token, "notifications")), { "notifications ok": r => r.status === 200 });
      if (Math.random() < 0.3) check(get(`${BASE}/api/reading/stats/summary?tzOffset=-330`, json(token, "stats")), { "stats ok": r => r.status === 200 });
      if (Math.random() < 0.3) check(get(`${BASE}/api/library`, json(token, "library")), { "library ok": r => r.status === 200 });
    });
  }
  sessionLength.add(Date.now() - started);
  pause(5);
}

export function handleSummary(data) {
  const out = __ENV.SUMMARY_FILE || `loadtest/results/${PROFILE}-summary.json`;
  return { [out]: JSON.stringify(data, null, 2), stdout: textSummary(data) };
}

// Small text summary (avoids a remote import, so the test runs offline).
function textSummary(data) {
  const m = data.metrics;
  const ms = v => (v === undefined ? "-" : `${Math.round(v)} ms`);
  const lines = [`\nPluma reader simulation (${PROFILE}, peak ${profile.peak} readers)`];
  lines.push(`requests: ${m.http_reqs.values.count} (${m.http_reqs.values.rate.toFixed(1)}/s), failed: ${(m.http_req_failed.values.rate * 100).toFixed(2)}%`);
  for (const step of ["feed", "book", "chapter", "progress", "catalog", "save", "stats"]) {
    const t = m[`http_req_duration{step:${step}}`];
    if (t) lines.push(`${step.padEnd(9)} p50 ${ms(t.values.med)}  p95 ${ms(t.values["p(95)"])}  p99 ${ms(t.values["p(99)"])}`);
  }
  if (m.shed_rate) lines.push(`shed (503, retried): ${(m.shed_rate.values.rate * 100).toFixed(2)}% of attempts`);
  if (m.degraded_feeds) lines.push(`feeds served from the shared fallback list: ${m.degraded_feeds.values.count}`);
  lines.push(`chapters read: ${m.chapters_read ? m.chapters_read.values.count : 0}, books finished: ${m.books_finished ? m.books_finished.values.count : 0}`);
  const failed = Object.entries(data.metrics).filter(([, v]) => v.thresholds && Object.values(v.thresholds).some(t => !t.ok)).map(([k]) => k);
  lines.push(failed.length ? `THRESHOLDS FAILED: ${failed.join(", ")}` : "all thresholds passed");
  return `${lines.join("\n")}\n`;
}
