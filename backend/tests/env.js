// Runs before each test file loads any app code.
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-that-is-long-enough-123456";
process.env.AI_KEYS_ENCRYPTION_SECRET = "test-ai-secret-that-is-long-enough-654321";
process.env.CLIENT_URLS = "http://localhost:3000";
process.env.BCRYPT_ROUNDS = "4";
process.env.MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/unused";
delete process.env.REDIS_URL;
delete process.env.KAFKA_BROKERS;
delete process.env.GEMINI_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
// Parallel test workers starve each other of CPU, which would look like
// overload to the load shedder. Its own test turns it back on.
process.env.LOAD_SHEDDING = "false";
