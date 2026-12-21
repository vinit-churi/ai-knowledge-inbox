import type { Config } from "./config.js";
import { ChunksRepo } from "./db/chunksRepo.js";
import type { Db } from "./db/database.js";
import { ItemsRepo } from "./db/itemsRepo.js";
import { AnswerService } from "./generation/answerService.js";
import { IngestService } from "./ingestion/ingestService.js";
import { JobQueue } from "./ingestion/jobQueue.js";
import type { PageFetcher } from "./ingestion/safeFetch.js";
import { ItemsService } from "./items/itemsService.js";
import type { Logger } from "./logger.js";
import type { ChatProvider, EmbeddingProvider } from "./providers/types.js";
import { Retriever } from "./retrieval/retriever.js";
import { VectorIndex } from "./retrieval/vectorIndex.js";

export interface Dependencies {
  config: Config;
  logger: Logger;
  db: Db;
  embedder: EmbeddingProvider;
  chat: ChatProvider;
  fetchPage: PageFetcher;
}

export interface Services {
  ingest: IngestService;
  items: ItemsService;
  answers: AnswerService;
  queue: JobQueue;
  vectorIndex: VectorIndex;
}

/**
 * The one place where objects are wired together. The server, the tests and the evaluation
 * script all build their services here and differ only in the dependencies they pass in
 * (real providers and network, or fakes).
 */
export function buildServices(deps: Dependencies): Services {
  const { config, logger, db, embedder, chat, fetchPage } = deps;
  const itemsRepo = new ItemsRepo(db);
  const chunksRepo = new ChunksRepo(db);

  const vectorIndex = new VectorIndex();
  vectorIndex.load(chunksRepo.loadVectors(embedder.model));
  const staleChunks = chunksRepo.countWithOtherModel(embedder.model);
  if (staleChunks > 0) {
    logger.warn({
      event: "stale_embeddings",
      chunks: staleChunks,
      embedding_model: embedder.model,
      msg: "Some chunks were embedded with a different model and are excluded from search until re-ingested.",
    });
  }

  const queue = new JobQueue(config.INGEST_CONCURRENCY);
  const ingest = new IngestService(
    db,
    itemsRepo,
    chunksRepo,
    vectorIndex,
    embedder,
    fetchPage,
    queue,
    {
      chunking: { maxChars: config.CHUNK_MAX_CHARS, minChars: config.CHUNK_MIN_CHARS },
      maxContentChars: config.MAX_CONTENT_CHARS,
      minExtractedChars: config.MIN_EXTRACTED_CHARS,
    },
    logger,
  );
  const retriever = new Retriever(chunksRepo, vectorIndex, embedder, {
    candidatesPerRanker: config.CANDIDATES_PER_RANKER,
    maxChunksPerItem: config.MAX_CHUNKS_PER_ITEM,
  });
  const answers = new AnswerService(itemsRepo, retriever, embedder, chat, { maxAnswerTokens: config.MAX_ANSWER_TOKENS });
  const items = new ItemsService(itemsRepo, vectorIndex);

  return { ingest, items, answers, queue, vectorIndex };
}
