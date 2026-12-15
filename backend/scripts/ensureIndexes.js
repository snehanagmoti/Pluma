#!/usr/bin/env node
// Creates every index declared in the Mongoose models. Idempotent: existing
// indexes are left alone and nothing is dropped. Run on each deploy (before
// the new version takes traffic) so production can set MONGO_AUTO_INDEX=false
// and API instances never build indexes while serving requests.
require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is required");
  const modelsDir = path.join(__dirname, "../src/models");
  for (const file of fs.readdirSync(modelsDir).filter(name => name.endsWith(".js"))) require(path.join(modelsDir, file));
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, serverSelectionTimeoutMS: 15_000 });
  for (const model of Object.values(mongoose.models)) {
    const started = Date.now();
    await model.createIndexes();
    console.log(`indexes ok: ${model.collection.collectionName} (${Date.now() - started} ms)`);
  }
};

run()
  .catch(err => { console.error(err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
