const crypto = require("crypto");
const mongoose = require("mongoose");
const request = require("supertest");

const connectTestDb = async () => {
  const base = process.env.TEST_MONGO_BASE_URI;
  const dbName = `pluma_test_${crypto.randomBytes(4).toString("hex")}`;
  await mongoose.connect(base, { dbName });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
};

const disconnectTestDb = async () => {
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
};

const clearCollections = async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map(collection => collection.deleteMany({})));
};

let counter = 0;
const registerUser = async (app, overrides = {}) => {
  counter += 1;
  const body = {
    username: `reader_${counter}_${crypto.randomBytes(2).toString("hex")}`,
    email: `reader${counter}_${crypto.randomBytes(2).toString("hex")}@pluma.test`,
    password: "correct-horse-battery",
    ...overrides,
  };
  const res = await request(app).post("/api/auth/register").set("X-Auth-Mode", "bearer").send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...body, id: res.body._id, token: res.body.token, auth: { Authorization: `Bearer ${res.body.token}` } };
};

module.exports = { connectTestDb, disconnectTestDb, clearCollections, registerUser };
