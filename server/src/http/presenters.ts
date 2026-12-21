import { LIMITS } from "../config.js";
import type { ItemWithChunkCount } from "../db/itemsRepo.js";
import type { AnswerResult } from "../generation/answerService.js";

/** Database rows and service results in, wire format out. The only place response shapes are defined. */
export function presentItem(item: ItemWithChunkCount) {
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    source_url: item.source_url,
    status: item.status,
    error: item.status === "failed" ? { code: item.error_code ?? "internal_error", message: item.error_message ?? "" } : null,
    preview: (item.content ?? "").slice(0, LIMITS.previewChars),
    chunk_count: item.chunk_count,
    truncated: item.truncated === 1,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

export function presentAnswer(result: AnswerResult, requestId: string) {
  return {
    status: result.status,
    answer: result.answer,
    message: result.message,
    warnings: result.warnings,
    sources: result.sources.map((source) => ({
      marker: source.marker,
      cited: source.cited,
      item_id: source.item_id,
      chunk_id: source.chunk_id,
      title: source.item_title,
      source_type: source.item_type,
      source_url: source.source_url,
      // Always the stored chunk text, never text the model reproduced: a snippet is a true quotation.
      snippet: source.text,
      score: source.score === null ? null : Number(source.score.toFixed(4)),
      saved_at: source.item_created_at,
    })),
    meta: {
      request_id: requestId,
      retrieval_mode: result.retrievalMode,
      chat_model: result.chatModel,
      embedding_model: result.embeddingModel,
      latency_ms: result.latencyMs,
    },
  };
}
