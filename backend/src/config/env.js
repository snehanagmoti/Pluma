// Validates process.env once at startup so misconfiguration fails fast with a
// clear message instead of surfacing later as a confusing runtime error.
const { z } = require("zod");

const PLACEHOLDER = /^replace-with/i;

const trustProxy = z
  .string()
  .optional()
  .transform(value => {
    if (value === undefined || value === "" || value === "false") return false;
    if (value === "true") return true;
    const hops = Number(value);
    return Number.isInteger(hops) && hops >= 0 ? hops : value; // number of hops, or a subnet list
  });

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(5000),
    MONGO_URI: z.string().min(1, "MONGO_URI is required"),
    JWT_SECRET: z.string().min(1, "JWT_SECRET is required"),
    AI_KEYS_ENCRYPTION_SECRET: z.string().optional(),
    CLIENT_URL: z.string().optional(),
    CLIENT_URLS: z.string().optional(),
    // Public URL of this deployment (the API serves the web client there).
    PUBLIC_URL: z.string().url().optional(),
    RENDER_EXTERNAL_URL: z.string().optional(),
    // Set to the number of reverse proxies in front of the API (1 on most PaaS hosts).
    // Left unset, X-Forwarded-For is ignored so clients cannot spoof their IP.
    TRUST_PROXY: trustProxy,
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),
    REDIS_URL: z.string().optional(),
    JOBS_REDIS_URL: z.string().optional(),
    METRICS_TOKEN: z.string().optional(),
    JOBS_TRIGGER_TOKEN: z.string().optional(),
    KAFKA_BROKERS: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;
    for (const key of ["JWT_SECRET", "AI_KEYS_ENCRYPTION_SECRET"]) {
      const value = env[key] || "";
      if (value.length < 32 || PLACEHOLDER.test(value)) {
        ctx.addIssue({ code: "custom", path: [key], message: `${key} must be a random secret of at least 32 characters in production` });
      }
    }
    if (env.JWT_SECRET && env.JWT_SECRET === env.AI_KEYS_ENCRYPTION_SECRET) {
      ctx.addIssue({ code: "custom", path: ["AI_KEYS_ENCRYPTION_SECRET"], message: "AI_KEYS_ENCRYPTION_SECRET must differ from JWT_SECRET" });
    }
    if (!env.CLIENT_URLS && !env.CLIENT_URL && !env.PUBLIC_URL && !env.RENDER_EXTERNAL_URL) {
      ctx.addIssue({ code: "custom", path: ["PUBLIC_URL"], message: "Set PUBLIC_URL (or CLIENT_URLS) to the site's public address in production" });
    }
  });

const loadEnv = (source = process.env) => {
  const result = schema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues.map(issue => `  - ${issue.path.join(".") || "env"}: ${issue.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
};

module.exports = { loadEnv };
