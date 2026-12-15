const { loadEnv } = require("../src/config/env");
const { assertSafeTarget } = require("../scripts/assertSafeTarget");

const strong = "x".repeat(40);

describe("environment validation", () => {
  it("accepts a minimal development config", () => {
    const env = loadEnv({ MONGO_URI: "mongodb://127.0.0.1/pluma", JWT_SECRET: "dev" });
    expect(env.PORT).toBe(5000);
    expect(env.TRUST_PROXY).toBe(false);
  });

  it("requires MONGO_URI and JWT_SECRET", () => {
    expect(() => loadEnv({})).toThrow(/MONGO_URI[\s\S]*JWT_SECRET/);
  });

  it("rejects weak, placeholder or shared secrets in production", () => {
    const base = { NODE_ENV: "production", MONGO_URI: "mongodb://db/pluma", CLIENT_URLS: "https://pluma.app" };
    expect(() => loadEnv({ ...base, JWT_SECRET: "short", AI_KEYS_ENCRYPTION_SECRET: strong })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...base, JWT_SECRET: "replace-with-a-long-random-secret-xxxxxxxx", AI_KEYS_ENCRYPTION_SECRET: strong })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...base, JWT_SECRET: strong, AI_KEYS_ENCRYPTION_SECRET: strong })).toThrow(/must differ/);
    expect(() => loadEnv({ ...base, JWT_SECRET: strong, AI_KEYS_ENCRYPTION_SECRET: "y".repeat(40) })).not.toThrow();
  });

  it("requires a public address in production", () => {
    const secrets = { NODE_ENV: "production", MONGO_URI: "m", JWT_SECRET: strong, AI_KEYS_ENCRYPTION_SECRET: "y".repeat(40) };
    expect(() => loadEnv(secrets)).toThrow(/PUBLIC_URL/);
    expect(() => loadEnv({ ...secrets, PUBLIC_URL: "https://pluma.app" })).not.toThrow();
  });

  it("parses TRUST_PROXY hop counts", () => {
    expect(loadEnv({ MONGO_URI: "m", JWT_SECRET: "s", TRUST_PROXY: "1" }).TRUST_PROXY).toBe(1);
    expect(loadEnv({ MONGO_URI: "m", JWT_SECRET: "s", TRUST_PROXY: "true" }).TRUST_PROXY).toBe(true);
  });
});

describe("destructive script guard", () => {
  const original = process.env.NODE_ENV;
  afterEach(() => { process.env.NODE_ENV = original; delete process.env.ALLOW_REMOTE_SEED; });

  it("allows local databases", () => {
    expect(() => assertSafeTarget("mongodb://127.0.0.1:27017/pluma")).not.toThrow();
    expect(() => assertSafeTarget("mongodb://localhost/pluma")).not.toThrow();
  });

  it("blocks remote and Atlas databases unless explicitly overridden", () => {
    expect(() => assertSafeTarget("mongodb+srv://u:p@cluster0.abc.mongodb.net/pluma")).toThrow(/non-local/);
    expect(() => assertSafeTarget("mongodb://db.prod.internal:27017/pluma")).toThrow(/non-local/);
    process.env.ALLOW_REMOTE_SEED = "yes-i-understand";
    expect(() => assertSafeTarget("mongodb://staging-db:27017/pluma")).not.toThrow();
  });

  it("always blocks when NODE_ENV is production", () => {
    process.env.NODE_ENV = "production";
    expect(() => assertSafeTarget("mongodb://127.0.0.1/pluma")).toThrow(/production/);
  });
});
