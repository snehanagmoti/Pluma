// Drops the entire configured database. Local development only.
require("dotenv").config();
const mongoose = require("mongoose");
const { assertSafeTarget } = require("./scripts/assertSafeTarget");

const run = async () => {
  const uri = process.env.MONGO_URI;
  assertSafeTarget(uri, "drop the database");
  await mongoose.connect(uri);
  console.log(`Dropping database "${mongoose.connection.name}"...`);
  await mongoose.connection.db.dropDatabase();
  console.log("Database dropped.");
  await mongoose.disconnect();
};

run().catch(err => {
  console.error(err.message);
  process.exit(1);
});
