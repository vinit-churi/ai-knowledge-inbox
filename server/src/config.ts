import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * Every tunable lives here, is read from the environment once at startup, and has a default.
 * Nothing else in the codebase touches process.env.
 */
const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_PATH: z.string().default("./data/inbox.db"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  // Any OpenAI-compatible API works: set OPENAI_BASE_URL to point at Gemini, Ollama, OpenRouter...
  OPENAI_API_KEY: z.string().min(1, "OPENAI_API_KEY is required (copy .env.example to .env and set it)"),
  OPENAI_BASE_URL: z.string().url().optional(),
  EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  CHAT_MODEL: z.string().default("gpt-6-luna"),
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  MAX_ANSWER_TOKENS: z.coerce.number().int().positive().default(1_500),

  // Chunking (characters; ~4 characters per English token, so 1,600 chars is about 400 tokens).
  CHUNK_MAX_CHARS: z.coerce.number().int().min(200).default(1_600),
  CHUNK_MIN_CHARS: z.coerce.number().int().min(0).default(200),

  // Ingestion limits.
  MAX_CONTENT_CHARS: z.coerce.number().int().positive().default(200_000),
  // Below this, a fetched page is treated as "no readable content". A JavaScript app shell
  // ("You need to enable JavaScript to run this app.") is ~50 characters; a real page is more.
  MIN_EXTRACTED_CHARS: z.coerce.number().int().positive().default(100),
  FETCH_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  FETCH_MAX_BYTES: z.coerce.number().int().positive().default(2_000_000),
  FETCH_MAX_REDIRECTS: z.coerce.number().int().min(0).default(5),
  INGEST_CONCURRENCY: z.coerce.number().int().min(1).default(2),

  // Retrieval.
  TOP_K: z.coerce.number().int().min(1).max(20).default(6),
  CANDIDATES_PER_RANKER: z.coerce.number().int().min(1).default(20),
  MAX_CHUNKS_PER_ITEM: z.coerce.number().int().min(1).default(3),
});

export type Config = z.infer<typeof envSchema>;

export class ConfigError extends Error {}

/** Reads the repo-root .env into process.env if the file exists. Real environment variables win. */
export function loadEnvFile(): void {
  const envPath = fileURLToPath(new URL("../../.env", import.meta.url));
  if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
    throw new ConfigError(`Invalid configuration:\n${problems.join("\n")}`);
  }
  return parsed.data;
}

/** Request-shape limits. Constants rather than env vars: changing them changes the API contract. */
export const LIMITS = {
  noteMaxChars: 20_000,
  titleMaxChars: 200,
  urlMaxChars: 2_048,
  questionMaxChars: 1_000,
  jsonBodyBytes: 100 * 1024,
  listDefault: 50,
  listMax: 200,
  previewChars: 240,
} as const;
