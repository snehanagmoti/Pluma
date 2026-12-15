// One in-memory MongoDB for the whole run; each test file uses its own database.
const { MongoMemoryServer } = require("mongodb-memory-server");

module.exports = async () => {
  const mongod = await MongoMemoryServer.create();
  globalThis.__MONGOD__ = mongod;
  process.env.TEST_MONGO_BASE_URI = mongod.getUri();
};
