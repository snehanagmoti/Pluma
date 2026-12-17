#!/usr/bin/env node
// Online A/B report: click-through per experiment variant from logged
// impressions ("rec:<variant>:<slot>") and opens of the same books by the
// same readers within a day.
//   npm run rec:report -- --days 7
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const Interaction = require("../src/models/Interaction");

const daysArg = process.argv.indexOf("--days");
const DAYS = Number(daysArg > 0 ? process.argv[daysArg + 1] : 7) || 7;

(async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is required");
  await mongoose.connect(process.env.MONGO_URI);
  const since = new Date(Date.now() - DAYS * 86400000);
  const rows = await Interaction.aggregate([
    { $match: { event: "impression", context: /^rec:/, createdAt: { $gte: since } } },
    { $project: { user: 1, canonicalId: 1, createdAt: 1, variant: { $arrayElemAt: [{ $split: ["$context", ":"] }, 1] } } },
    { $lookup: {
      from: "interactions",
      let: { user: "$user", id: "$canonicalId", at: "$createdAt" },
      pipeline: [
        { $match: { $expr: { $and: [
          { $eq: ["$user", "$$user"] }, { $eq: ["$canonicalId", "$$id"] }, { $eq: ["$event", "open"] },
          { $gte: ["$createdAt", "$$at"] }, { $lte: ["$createdAt", { $add: ["$$at", 86400000] }] },
        ] } } },
        { $limit: 1 },
      ],
      as: "opened",
    } },
    { $group: { _id: "$variant", impressions: { $sum: 1 }, opens: { $sum: { $size: "$opened" } }, readers: { $addToSet: "$user" } } },
    { $project: { impressions: 1, opens: 1, readers: { $size: "$readers" } } },
    { $sort: { _id: 1 } },
  ]).allowDiskUse(true);
  console.log(`Last ${DAYS} days`);
  console.log("variant     readers  impressions  opens   CTR");
  for (const row of rows) {
    console.log(`${String(row._id).padEnd(10)}  ${String(row.readers).padStart(7)}  ${String(row.impressions).padStart(11)}  ${String(row.opens).padStart(5)}  ${(row.opens / Math.max(1, row.impressions) * 100).toFixed(2)}%`);
  }
  if (!rows.length) console.log("(no tagged impressions yet)");
})()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
