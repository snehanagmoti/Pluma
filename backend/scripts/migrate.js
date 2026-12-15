#!/usr/bin/env node
// Runs pending database migrations in order, once per database.
//
//   npm run migrate            apply pending migrations
//   npm run migrate -- --list  show applied / pending
//
// Each file in scripts/migrations exports { description, up(db) }. Applied
// migrations are recorded in the `_migrations` collection. A lock document
// prevents two deploys (or instances) from running migrations at once.
// Migrations must be idempotent: safe to re-run if a deploy is retried.
require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");
const os = require("os");
const mongoose = require("mongoose");

const DIR = path.join(__dirname, "migrations");
const LOCK_ID = "migration-lock";
const LOCK_TTL_MS = 10 * 60_000;

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is required");
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15_000 });
  const db = mongoose.connection.db;
  const records = db.collection("_migrations");
  const files = fs.readdirSync(DIR).filter(name => /^\d{3}-.+\.js$/.test(name)).sort();
  const applied = new Set((await records.find({ _id: { $ne: LOCK_ID } }).project({ _id: 1 }).toArray()).map(r => r._id));

  if (process.argv.includes("--list")) {
    for (const name of files) console.log(`${applied.has(name) ? "applied " : "pending "} ${name}`);
    return;
  }

  const pending = files.filter(name => !applied.has(name));
  if (!pending.length) {
    console.log("No pending migrations.");
    return;
  }

  // Acquire the lock (or take over a stale one left by a crashed run).
  const now = new Date();
  try {
    await records.insertOne({ _id: LOCK_ID, holder: `${os.hostname()}:${process.pid}`, expiresAt: new Date(now.getTime() + LOCK_TTL_MS) });
  } catch (err) {
    if (err.code !== 11000) throw err;
    const stale = await records.findOneAndUpdate(
      { _id: LOCK_ID, expiresAt: { $lt: now } },
      { $set: { holder: `${os.hostname()}:${process.pid}`, expiresAt: new Date(now.getTime() + LOCK_TTL_MS) } }
    );
    if (!stale) throw new Error("Another migration run holds the lock; try again shortly.", { cause: err });
  }

  try {
    for (const name of pending) {
      const migration = require(path.join(DIR, name));
      const started = Date.now();
      const summary = await migration.up(db);
      await records.insertOne({ _id: name, description: migration.description || "", appliedAt: new Date(), durationMs: Date.now() - started, summary: summary || "" });
      console.log(`applied ${name}${summary ? `: ${summary}` : ""}`);
    }
  } finally {
    await records.deleteOne({ _id: LOCK_ID });
  }
};

run()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
