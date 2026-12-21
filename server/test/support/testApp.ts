import { pino } from "pino";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { buildServices } from "../../src/container.js";
import { openDatabase, type Db } from "../../src/db/database.js";
import { IngestError } from "../../src/errors.js";
import type { PageFetcher } from "../../src/ingestion/safeFetch.js";
import { FakeChat, FakeEmbedder } from "./fakes.js";

export interface TestAppOptions {
  db?: Db;
  fetchPage?: PageFetcher;
}

/** The real app and services on an in-memory database, with fake AI providers and no network. */
export function createTestApp(options: TestAppOptions = {}) {
  const config = loadConfig({ OPENAI_API_KEY: "test-key", DATABASE_PATH: ":memory:" });
  const logger = pino({ level: "silent" });
  const db = options.db ?? openDatabase(":memory:");
  const embedder = new FakeEmbedder();
  const chat = new FakeChat();
  const fetchPage: PageFetcher =
    options.fetchPage ??
    (async () => {
      throw new IngestError("fetch_failed", "No network in tests.");
    });

  const services = buildServices({ config, logger, db, embedder, chat, fetchPage });
  const app = createApp(config, logger, services);
  return { app, services, db, embedder, chat, config };
}

export function htmlPage(url: string, html: string) {
  return {
    finalUrl: url,
    status: 200,
    contentTypeHeader: "text/html; charset=utf-8",
    mediaType: "text/html",
    body: Buffer.from(html, "utf8"),
    redirects: 0,
  };
}
