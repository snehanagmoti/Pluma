#!/usr/bin/env node
// HTTP load test against a running API, using users created by seedScale.js.
//
//   npm run seed:scale -- --users 5000 --books 20000
//   npm run loadtest -- --connections 50 --duration 30
//
// Tokens are minted locally with JWT_SECRET (this is a local/staging tool;
// it never runs against production because it needs that secret), so the
// login brute-force limits are not what is being measured. Each request is
// made as a random seeded user, so per-user rate limits behave as they would
// with real traffic. Raise API_RATE_LIMIT_PER_MIN on the server if a single
// user is expected to exceed 300 requests a minute in your scenario.
//
// Latency budget: pass --p99 <ms> (and optionally --p50 <ms>) to make the run
// fail when the measured percentile is over budget, e.g. before a release:
//   npm run loadtest -- --duration 30 --p50 150 --p99 800
//   npm run loadtest -- --only book,chapter   (scenarios: recommendations, book,
//     chapter, catalog, library, trending)
require("dotenv").config({ quiet: true });
const autocannon = require("autocannon");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { assertSafeTarget } = require("./assertSafeTarget");

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, token, i, all) => {
  if (token.startsWith("--")) pairs.push([token.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "true"]);
  return pairs;
}, []));
const BASE = args.url || "http://localhost:5000";
const CONNECTIONS = Number(args.connections) || 50;
const DURATION = Number(args.duration) || 30;

const sample = { books: [], chapters: [] };
const pickFrom = list => list[Math.floor(Math.random() * list.length)];
const SCENARIOS = [
  { name: "recommendations", weight: 4, path: () => "/api/recommendations?limit=24" },
  { name: "book", weight: 3, path: () => `/api/books/${pickFrom(sample.books)}` },
  { name: "chapter", weight: 2, path: () => { const [book, chapter] = pickFrom(sample.chapters); return `/api/books/${book}/chapters/${chapter}`; } },
  { name: "catalog", weight: 3, path: () => `/api/books/all?page=${1 + Math.floor(Math.random() * 20)}&limit=24` },
  { name: "library", weight: 2, path: () => "/api/library" },
  { name: "trending", weight: 1, path: () => "/api/recommendations?mode=trending&limit=24" },
];
const ONLY = args.only ? SCENARIOS.filter(s => args.only.split(",").includes(s.name)) : null;
if (ONLY && !ONLY.length) throw new Error(`--only takes: ${SCENARIOS.map(s => s.name).join(", ")}`);
const pickScenario = () => {
  if (ONLY?.length) return ONLY[Math.floor(Math.random() * ONLY.length)];
  const total = SCENARIOS.reduce((sum, s) => sum + s.weight, 0);
  let roll = Math.random() * total;
  return SCENARIOS.find(s => (roll -= s.weight) < 0) || SCENARIOS[0];
};

const run = async () => {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is required to mint test tokens");
  assertSafeTarget(process.env.MONGO_URI, "load-test");
  await mongoose.connect(process.env.MONGO_URI);
  const users = await mongoose.connection.db.collection("users")
    .find({ email: /@seed\.pluma\.test$/ }, { projection: { _id: 1 } }).limit(5000).toArray();
  const books = await mongoose.connection.db.collection("books")
    .aggregate([{ $match: { privacy: "public", status: "published" } }, { $sample: { size: 2000 } }, { $project: { _id: 1 } }]).toArray();
  sample.books = books.map(b => String(b._id));
  const chapters = await mongoose.connection.db.collection("chapters")
    .find({ book: { $in: books.slice(0, 500).map(b => b._id) } }, { projection: { _id: 1, book: 1 } }).limit(2000).toArray();
  sample.chapters = chapters.map(c => [String(c.book), String(c._id)]);
  await mongoose.disconnect();
  if (!sample.books.length || !sample.chapters.length) throw new Error("No seeded books/chapters found. Run: npm run seed:scale");
  if (!users.length) throw new Error("No seeded users found. Run: npm run seed:scale");
  const tokens = users.map(u => jwt.sign({ id: String(u._id), isAdmin: false }, process.env.JWT_SECRET, { expiresIn: "1h" }));
  console.log(`Load testing ${BASE} with ${CONNECTIONS} connections for ${DURATION}s as ${tokens.length} users`);

  const instance = autocannon({
    url: BASE,
    connections: CONNECTIONS,
    duration: DURATION,
    requests: [{
      setupRequest: req => ({
        ...req,
        method: "GET",
        path: pickScenario().path(),
        headers: { ...req.headers, authorization: `Bearer ${tokens[Math.floor(Math.random() * tokens.length)]}` },
      }),
    }],
  }, (err, result) => {
    if (err) throw err;
    const nonOk = result.non2xx;
    console.log(`\nRequests/sec  avg ${result.requests.average}  |  total ${result.requests.total}`);
    console.log(`Latency (ms)  p50 ${result.latency.p50}  p90 ${result.latency.p90}  p99 ${result.latency.p99}  max ${result.latency.max}`);
    console.log(`Errors ${result.errors}  timeouts ${result.timeouts}  non-2xx ${nonOk}`);
    if (result.errors || result.timeouts) process.exitCode = 1;
    for (const percentile of ["p50", "p99"]) {
      const budget = Number(args[percentile]);
      if (budget && result.latency[percentile] > budget) {
        console.log(`Over budget: ${percentile} ${result.latency[percentile]}ms > ${budget}ms`);
        process.exitCode = 1;
      }
    }
  });
  autocannon.track(instance, { renderProgressBar: true, renderResultsTable: false });
};

run().catch(err => { console.error(err.message); process.exitCode = 1; });
