const mongoose = require("mongoose");
const logger = require("../utils/logger");

mongoose.set("strictQuery", true);

mongoose.connection.on("disconnected", () => logger.warn("MongoDB disconnected"));
mongoose.connection.on("reconnected", () => logger.info("MongoDB reconnected"));

// Connects with bounded pool and timeouts. In production a failed initial
// connection throws so the process exits and the platform restarts it, rather
// than serving traffic that can only fail. In development the API stays up so
// /health/ready can report the problem.
const connectDB = async (uri = process.env.MONGO_URI) => {
  try {
    const conn = await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 10_000,
      maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 50,
      minPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE) || 0,
      socketTimeoutMS: 45_000,
      autoIndex: process.env.MONGO_AUTO_INDEX !== "false",
    });
    logger.info({ host: conn.connection.host, db: conn.connection.name }, "MongoDB connected");
    return conn;
  } catch (error) {
    logger.error({ err: error.message }, "MongoDB connection failed");
    if (process.env.NODE_ENV === "production") throw error;
    return null;
  }
};

module.exports = connectDB;
