#!/usr/bin/env node
// Large-scale, realistic synthetic data for load and recommendation testing.
//
//   npm run seed:scale -- --users 20000 --books 100000 --saves 25
//   npm run seed:scale -- --reset            (removes only data this script created)
//
// Realism matters for load tests, so the data is not uniform:
//  - book popularity follows a Zipf (power-law) curve, like real catalogs;
//  - each reader has 1-3 favourite genres and mostly saves books from them,
//    so collaborative filtering has real co-reading structure to find;
//  - library items, reading progress and implicit interactions are created
//    alongside, with counters (views, addedByCount, likes) kept consistent.
//
// Seeded users have emails ending in @seed.pluma.test and share one password
// (SEED_USER_PASSWORD, default "seed-password-123"). Writes go straight
// through the driver in large unordered batches.
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const { assertSafeTarget } = require("./assertSafeTarget");

const SEED_DOMAIN = "seed.pluma.test";
const GENRES = ["fantasy", "sci-fi", "romance", "mystery", "thriller", "horror", "historical fiction", "literary fiction",
  "young adult", "poetry", "dystopian", "adventure", "comedy", "drama", "nonfiction", "memoir", "self-help", "fan fiction"];
const WORDS = ["shadow", "river", "crown", "ember", "glass", "orchard", "tide", "lantern", "iron", "whisper", "harbor",
  "silver", "storm", "garden", "atlas", "raven", "summer", "frost", "echo", "mirror", "letters", "kingdom", "velvet", "signal"];

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, token, i, all) => {
  if (token.startsWith("--")) pairs.push([token.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "true"]);
  return pairs;
}, []));
const USERS = Number(args.users) || 5000;
const BOOKS = Number(args.books) || 20000;
const SAVES = Number(args.saves) || 20;
const AUTHOR_SHARE = Number(args.authorShare) || 0.1;
const BATCH = Number(args.batch) || 5000;
const ZIPF_S = 1.07;

// Deterministic PRNG so runs are reproducible (mulberry32).
let seed = Number(args.seed) || 42;
const rand = () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = list => list[Math.floor(rand() * list.length)];
const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
const title = () => { const w = () => pick(WORDS); const t = `${w()} of ${w()}`; return t[0].toUpperCase() + t.slice(1); };

// Zipf sampler over ranks [0, n) via inverse CDF with binary search.
const zipfSampler = n => {
  const cdf = new Float64Array(n);
  let total = 0;
  for (let k = 0; k < n; k += 1) { total += 1 / Math.pow(k + 1, ZIPF_S); cdf[k] = total; }
  return () => {
    const target = rand() * total;
    let lo = 0; let hi = n - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < target) lo = mid + 1; else hi = mid; }
    return lo;
  };
};

const insertBatched = async (collection, docs, label) => {
  for (let i = 0; i < docs.length; i += BATCH) {
    await collection.insertMany(docs.slice(i, i + BATCH), { ordered: false });
    process.stdout.write(`\r  ${label}: ${Math.min(i + BATCH, docs.length)}/${docs.length}`);
  }
  if (docs.length) process.stdout.write("\n");
};

const reset = async db => {
  const users = await db.collection("users").find({ email: { $regex: `@${SEED_DOMAIN.replace(/\./g, "\\.")}$` } }, { projection: { _id: 1 } }).toArray();
  const ids = users.map(u => u._id);
  const idStrings = ids.map(String);
  const bookIds = (await db.collection("books").find({ userId: { $in: idStrings } }, { projection: { _id: 1 } }).toArray()).map(b => b._id);
  await db.collection("chapters").deleteMany({ book: { $in: bookIds } });
  const results = await Promise.all([
    db.collection("books").deleteMany({ userId: { $in: idStrings } }),
    db.collection("libraryitems").deleteMany({ user: { $in: ids } }),
    db.collection("interactions").deleteMany({ user: { $in: ids } }),
    db.collection("readingprogresses").deleteMany({ user: { $in: ids } }),
    db.collection("users").deleteMany({ _id: { $in: ids } }),
  ]);
  console.log(`Removed seeded data: ${results.map(r => r.deletedCount).join(" / ")} (books / library / interactions / progress / users)`);
};

const run = async () => {
  const uri = process.env.MONGO_URI;
  assertSafeTarget(uri, "bulk-seed the database");
  await mongoose.connect(uri);
  // Make sure the app's indexes exist before bulk inserts (unique constraints included).
  for (const model of ["User", "Book", "LibraryItem", "Interaction", "ReadingProgress"]) require(`../src/models/${model}`);
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const { db } = mongoose.connection;

  await reset(db);
  if (args.reset) return;

  const started = Date.now();
  console.log(`Seeding ${USERS} users, ${BOOKS} books, ~${SAVES} saves per reader into "${db.databaseName}"`);
  const password = await bcrypt.hash(process.env.SEED_USER_PASSWORD || "seed-password-123", 10);
  const now = Date.now();
  const DAY = 86_400_000;

  // Users: a share of them are authors. Each reader gets 1-3 favourite genres.
  const users = Array.from({ length: USERS }, (_, i) => {
    const favorites = [...new Set(Array.from({ length: int(1, 3) }, () => pick(GENRES)))];
    return {
      _id: new mongoose.Types.ObjectId(),
      username: `seed_${i}`,
      email: `seed_${i}@${SEED_DOMAIN}`,
      password,
      authProvider: "local",
      bio: "",
      followers: [],
      followings: [],
      readingStats: { booksRead: 0, totalPagesRead: 0, favoriteGenres: favorites, readingStreak: 0 },
      createdAt: new Date(now - int(0, 720) * DAY),
      updatedAt: new Date(),
    };
  });
  await insertBatched(db.collection("users"), users, "users");

  const authors = users.slice(0, Math.max(1, Math.floor(USERS * AUTHOR_SHARE)));
  const chapters = [];
  const books = Array.from({ length: BOOKS }, () => {
    const author = pick(authors);
    const primary = rand() < 0.7 ? pick(author.readingStats.favoriteGenres) : pick(GENRES);
    const genres = [...new Set([primary, ...(rand() < 0.5 ? [pick(GENRES)] : [])])];
    const created = new Date(now - int(0, 720) * DAY);
    const bookId = new mongoose.Types.ObjectId();
    const chapterCount = int(1, 4);
    for (let c = 0; c < chapterCount; c += 1) {
      const repeat = int(20, 120);
      chapters.push({ book: bookId, order: c, title: `Chapter ${c + 1}`, content: `<p>${"Lorem ipsum dolor sit amet. ".repeat(repeat)}</p>`, summary: "", wordCount: repeat * 5, version: 1, createdAt: created, updatedAt: created });
    }
    return {
      _id: bookId,
      userId: String(author._id),
      authorName: author.username,
      title: title(),
      desc: `A ${genres.join(" and ")} story about ${pick(WORDS)} and ${pick(WORDS)}.`,
      genres,
      cover: "",
      privacy: "public",
      status: "published",
      publishedAt: created,
      chapterCount,
      rating: 0,
      ratingCount: 0,
      views: 0,
      addedByCount: 0,
      likes: [],
      comments: [],
      language: "en",
      createdAt: created,
      updatedAt: created,
    };
  });

  // Popularity rank is independent of insertion order; per genre so that
  // readers mostly pick popular books within the genres they like.
  const byGenre = new Map(GENRES.map(g => [g, []]));
  books.forEach(book => book.genres.forEach(g => byGenre.get(g).push(book)));
  for (const list of byGenre.values()) list.sort(() => rand() - 0.5);
  const samplers = new Map([...byGenre].map(([g, list]) => [g, list.length ? zipfSampler(list.length) : null]));
  const globalSampler = zipfSampler(books.length);
  const globalOrder = [...books].sort(() => rand() - 0.5);

  const libraryItems = [];
  const interactions = [];
  const progress = [];
  for (const user of users) {
    const chosen = new Map();
    const target = Math.max(1, Math.round(SAVES * (0.3 + rand() * 1.4)));
    for (let attempt = 0; chosen.size < target && attempt < target * 4; attempt += 1) {
      let book;
      if (rand() < 0.85) {
        const genre = pick(user.readingStats.favoriteGenres);
        const sampler = samplers.get(genre);
        book = sampler ? byGenre.get(genre)[sampler()] : globalOrder[globalSampler()];
      } else {
        book = globalOrder[globalSampler()];
      }
      if (book.userId !== String(user._id)) chosen.set(String(book._id), book);
    }
    for (const book of chosen.values()) {
      const r = rand();
      const status = r < 0.35 ? "finished" : r < 0.65 ? "reading" : "saved";
      const savedAt = new Date(Math.max(book.createdAt.getTime(), now - int(0, 365) * DAY));
      const stars = status === "finished" && rand() < 0.6 ? int(3, 5) : null;
      libraryItems.push({
        user: user._id, canonicalId: `pluma:${book._id}`, source: "pluma", book: book._id, externalKey: "",
        snapshot: { title: book.title, authorName: book.authorName, desc: book.desc, cover: "", genres: book.genres, rating: 0, ratingsCount: 0 },
        status, rating: stars, createdAt: savedAt, updatedAt: savedAt,
      });
      book.addedByCount += 1;
      book.views += int(1, 6);
      if (rand() < 0.4) book.likes.push(String(user._id));
      if (stars) { book.rating = (book.rating * book.ratingCount + stars) / (book.ratingCount + 1); book.ratingCount += 1; }
      interactions.push({ user: user._id, canonicalId: `pluma:${book._id}`, event: "open", value: 1, dwellSeconds: int(5, 1800), context: "seed", createdAt: savedAt, updatedAt: savedAt });
      if (status !== "saved") {
        const chapterTotal = book.chapterCount;
        progress.push({
          user: user._id, book: book._id,
          chapterIndex: status === "finished" ? chapterTotal - 1 : int(0, chapterTotal - 1),
          scrollPercent: status === "finished" ? 100 : int(0, 99),
          completedChapters: status === "finished" ? [...Array(chapterTotal).keys()] : [],
          completed: status === "finished",
          lastReadAt: savedAt, createdAt: savedAt, updatedAt: savedAt,
        });
      }
    }
    // Some browsing without saving, plus occasional dismissals.
    for (let i = 0; i < int(0, 10); i += 1) {
      const book = globalOrder[globalSampler()];
      book.views += 1;
      interactions.push({ user: user._id, canonicalId: `pluma:${book._id}`, event: rand() < 0.1 ? "dismiss" : "impression", value: 1, dwellSeconds: 0, context: "seed", createdAt: new Date(now - int(0, 90) * DAY), updatedAt: new Date() });
    }
  }
  for (const book of books) book.rating = Math.round(book.rating * 10) / 10;

  await insertBatched(db.collection("books"), books, "books");
  await insertBatched(db.collection("chapters"), chapters, "chapters");
  await insertBatched(db.collection("libraryitems"), libraryItems, "library items");
  await insertBatched(db.collection("interactions"), interactions, "interactions");
  await insertBatched(db.collection("readingprogresses"), progress, "reading progress");

  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s. Seeded users log in with SEED_USER_PASSWORD (default "seed-password-123").`);
};

run()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
