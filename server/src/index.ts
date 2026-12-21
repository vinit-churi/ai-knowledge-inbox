import { createApp } from "./app.js";
import { ConfigError, loadConfig, loadEnvFile } from "./config.js";
import { buildServices } from "./container.js";
import { openDatabase } from "./db/database.js";
import { createSafeFetcher } from "./ingestion/safeFetch.js";
import { createLogger } from "./logger.js";
import { createOpenAIClient, OpenAIChatProvider, OpenAIEmbeddingProvider } from "./providers/openai.js";

function main(): void {
  let config;
  try {
    loadEnvFile();
    config = loadConfig(); // fail fast: a missing key is reported now, not on the first request
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }

  const logger = createLogger(config.LOG_LEVEL);
  const db = openDatabase(config.DATABASE_PATH);
  const client = createOpenAIClient({
    apiKey: config.OPENAI_API_KEY,
    baseUrl: config.OPENAI_BASE_URL,
    timeoutMs: config.PROVIDER_TIMEOUT_MS,
  });

  const services = buildServices({
    config,
    logger,
    db,
    embedder: new OpenAIEmbeddingProvider(client, config.EMBEDDING_MODEL),
    chat: new OpenAIChatProvider(client, config.CHAT_MODEL),
    fetchPage: createSafeFetcher({
      timeoutMs: config.FETCH_TIMEOUT_MS,
      maxBytes: config.FETCH_MAX_BYTES,
      maxRedirects: config.FETCH_MAX_REDIRECTS,
    }),
  });

  const resumed = services.ingest.resumePending();
  const server = createApp(config, logger, services).listen(config.PORT, () => {
    logger.info({
      event: "server_started",
      port: config.PORT,
      embedding_model: config.EMBEDDING_MODEL,
      chat_model: config.CHAT_MODEL,
      indexed_chunks: services.vectorIndex.size,
      resumed_pending_items: resumed,
    });
  });

  const shutdown = (signal: string) => {
    logger.info({ event: "server_stopping", signal });
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
