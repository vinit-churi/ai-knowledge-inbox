import type { ChunksRepo, ChunkWithItem } from "../db/chunksRepo.js";
import { ProviderError } from "../errors.js";
import { elapsedMs, type Logger } from "../logger.js";
import type { EmbeddingProvider } from "../providers/types.js";
import { buildKeywordQuery, fuseByReciprocalRank, selectDiverse } from "./rank.js";
import type { VectorIndex } from "./vectorIndex.js";

export type RetrievalMode = "hybrid" | "keyword_only";

export interface RetrievedChunk extends ChunkWithItem {
  /** Cosine similarity to the question; null when the question could not be embedded. */
  score: number | null;
}

export interface RetrievalResult {
  mode: RetrievalMode;
  chunks: RetrievedChunk[];
}

export interface RetrieverOptions {
  candidatesPerRanker: number;
  maxChunksPerItem: number;
}

/**
 * Hybrid retrieval: semantic (vector) search and keyword (BM25) search each propose
 * candidates, and reciprocal rank fusion merges the two rankings.
 *
 * Embeddings match meaning but are weak on exact identifiers ("ERR-4012", a surname, a part
 * number); keyword search is the reverse. If the embedding provider is down, the keyword half
 * still works, so the query degrades to keyword-only instead of failing.
 */
export class Retriever {
  constructor(
    private readonly chunks: ChunksRepo,
    private readonly vectorIndex: VectorIndex,
    private readonly embedder: EmbeddingProvider,
    private readonly options: RetrieverOptions,
  ) {}

  async retrieve(question: string, topK: number, log: Logger): Promise<RetrievalResult> {
    const startedAt = performance.now();
    const { candidatesPerRanker, maxChunksPerItem } = this.options;

    const keywordQuery = buildKeywordQuery(question);
    const keywordIds = keywordQuery
      ? this.chunks.searchKeyword(keywordQuery, candidatesPerRanker).map((hit) => hit.chunkId)
      : [];

    let queryVector: Float32Array | null = null;
    try {
      queryVector = await this.embedder.embedQuery(question);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      // With no keyword matches either there is nothing to fall back to: let the caller report it.
      if (keywordIds.length === 0) throw error;
      log.warn({ event: "query_embedding_failed", upstream_status: error.upstreamStatus, error: error.message });
    }

    const vectorIds = queryVector
      ? this.vectorIndex.search(queryVector, candidatesPerRanker).map((hit) => hit.chunkId)
      : [];
    const fusedIds = fuseByReciprocalRank([vectorIds, keywordIds]);

    const rowsById = new Map(this.chunks.findWithItems(fusedIds).map((row) => [row.chunk_id, row]));
    const ranked = fusedIds
      .map((chunkId) => rowsById.get(chunkId))
      .filter((row): row is ChunkWithItem => row !== undefined)
      .map((row) => ({ ...row, chunkId: row.chunk_id, itemId: row.item_id }));
    const selected = selectDiverse(ranked, topK, maxChunksPerItem);

    const scores = queryVector
      ? this.vectorIndex.scoresFor(queryVector, selected.map((chunk) => chunk.chunk_id))
      : new Map<number, number>();
    const chunks: RetrievedChunk[] = selected.map(({ chunkId: _chunkId, itemId: _itemId, ...row }) => ({
      ...row,
      score: scores.get(row.chunk_id) ?? null,
    }));

    const mode: RetrievalMode = queryVector ? "hybrid" : "keyword_only";
    // The most useful log line in the app: it answers "why did it say that?" after the fact.
    log.info({
      event: "retrieved",
      mode,
      vector_candidates: vectorIds.length,
      keyword_candidates: keywordIds.length,
      selected: chunks.map((chunk) => ({
        chunk_id: chunk.chunk_id,
        item_id: chunk.item_id,
        score: chunk.score === null ? null : Number(chunk.score.toFixed(3)),
      })),
      duration_ms: elapsedMs(startedAt),
    });
    return { mode, chunks };
  }
}
