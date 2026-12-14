import "dotenv/config";
import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  /** 64 hex chars (32 bytes) used for AES-256-GCM encryption of tokens and API keys. */
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_KEY must be 64 hex characters"),
  SESSION_SECRET: z.string().min(32),
  SESSION_TTL_HOURS: z.coerce.number().default(72),
  /** URL where the dashboard is served (used for redirects after OAuth). */
  APP_BASE_URL: z.string().url().default("http://localhost:5173"),
  /** Public HTTPS base URL (Cloudflare tunnel). Instagram fetches media from here. */
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:3000"),
  MEDIA_ROOT: z.string().default("./storage/media"),
  COOKIE_SECURE: bool,
  TRUST_PROXY: bool,
  LOG_LEVEL: z.string().default("info"),

  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(10).optional(),
  ADMIN_NAME: z.string().default("School Administrator"),

  META_MODE: z.enum(["live", "sandbox"]).default("sandbox"),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  /** Optional: Facebook Login for Business configuration ID (used instead of the scope list). */
  META_CONFIG_ID: z.string().optional(),
  META_GRAPH_VERSION: z.string().default("v26.0"),
  META_SANDBOX_URL: z.string().optional(),

  WAHA_URL: z.string().url().optional(),
  WAHA_API_KEY: z.string().optional(),
  WAHA_SESSION: z.string().default("default"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  SMTP_SECURE: bool,

  /** Optional bootstrap keys. They can also be entered (encrypted) in AI Provider Settings. */
  ANTHROPIC_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  CLOUDFLARE_ACCOUNT_ID: z.string().optional(),
  CLOUDFLARE_API_TOKEN: z.string().optional(),
  PEXELS_API_KEY: z.string().optional(),
  PIXABAY_API_KEY: z.string().optional(),
  AZURE_SPEECH_KEY: z.string().optional(),
  AZURE_SPEECH_REGION: z.string().optional(),

  WORKER_CONCURRENCY: z.coerce.number().default(2),
  DISPATCH_INTERVAL_SEC: z.coerce.number().default(30),
  DISABLE_REPEATABLE_JOBS: bool,
  /** Optional: serve the built dashboard from this folder (single-container mode). Compose uses nginx instead. */
  WEB_DIST: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  // Blank lines in .env (e.g. `META_APP_ID=`) mean "not set".
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n  ");
    throw new Error(`Invalid environment configuration:\n  ${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === "production") {
    if (/^0+$/.test(env.ENCRYPTION_KEY)) throw new Error("ENCRYPTION_KEY must be changed in production");
    if (env.SESSION_SECRET.includes("change-me")) throw new Error("SESSION_SECRET must be changed in production");
  }
  return env;
}

export const env = load();
export const isProd = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test";
