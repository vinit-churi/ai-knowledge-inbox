import type { ItemsRepo } from "../db/itemsRepo.js";
import { describeProviderFailure, ProviderError } from "../errors.js";
import { elapsedMs, type Logger } from "../logger.js";
import type { ChatProvider, EmbeddingProvider } from "../providers/types.js";
import type { RetrievalMode, RetrievedChunk, Retriever } from "../retrieval/retriever.js";
import { checkCitations, isNoAnswer } from "./citations.js";
import { buildUserPrompt, SYSTEM_PROMPT } from "./prompt.js";

/**
 * - answered:     the model produced an answer from the sources.
 * - no_answer:    nothing is saved, or the sources do not contain the answer. Not an error.
 * - sources_only: retrieval worked but the model call did not; the passages are still useful.
 */
export type AnswerStatus = "answered" | "no_answer" | "sources_only";
export type AnswerWarning = "uncited" | "truncated";

export interface AnswerSource extends RetrievedChunk {
  /** The n in [n]. */
  marker: number;
  cited: boolean;
}

export interface AnswerResult {
  status: AnswerStatus;
  answer: string | null;
  message: string | null;
  warnings: AnswerWarning[];
  sources: AnswerSource[];
  retrievalMode: RetrievalMode;
  chatModel: string;
  embeddingModel: string;
  latencyMs: number;
}

const MESSAGES = {
  nothingSaved: "Nothing in your inbox is ready to search yet. Save a note or a URL first.",
  nothingRetrieved: "No saved content matched this question.",
  notInSources: "I couldn't find this in your saved items.",
  modelUnavailable: "There is no written answer, but these are the most relevant passages from your inbox.",
  emptyAnswer:
    "The language model returned an empty answer. These are the most relevant passages from your inbox.",
} as const;

export interface AnswerServiceOptions {
  maxAnswerTokens: number;
}

/** The query pipeline: retrieve, prompt, generate, then verify what came back. */
export class AnswerService {
  constructor(
    private readonly items: ItemsRepo,
    private readonly retriever: Retriever,
    private readonly embedder: EmbeddingProvider,
    private readonly chat: ChatProvider,
    private readonly options: AnswerServiceOptions,
  ) {}

  async answer(question: string, topK: number, log: Logger): Promise<AnswerResult> {
    const startedAt = performance.now();
    const finish = (
      status: AnswerStatus,
      fields: { answer?: string; message?: string; warnings?: AnswerWarning[]; sources?: AnswerSource[]; mode?: RetrievalMode },
    ): AnswerResult => ({
      status,
      answer: fields.answer ?? null,
      message: fields.message ?? null,
      warnings: fields.warnings ?? [],
      sources: fields.sources ?? [],
      retrievalMode: fields.mode ?? "hybrid",
      chatModel: this.chat.model,
      embeddingModel: this.embedder.model,
      latencyMs: elapsedMs(startedAt),
    });

    // Decided in code, before any provider call: an empty inbox can never produce a
    // general-knowledge answer, and it costs nothing.
    if (this.items.countReady() === 0) {
      log.info({ event: "query_skipped", reason: "no_ready_items" });
      return finish("no_answer", { message: MESSAGES.nothingSaved });
    }

    const { mode, chunks } = await this.retriever.retrieve(question, topK, log);
    const uncitedSources = chunks.map((chunk, index) => ({ ...chunk, marker: index + 1, cited: false }));
    if (chunks.length === 0) return finish("no_answer", { message: MESSAGES.nothingRetrieved, mode });

    const generationStartedAt = performance.now();
    let completion;
    try {
      completion = await this.chat.complete({
        system: SYSTEM_PROMPT,
        user: buildUserPrompt(question, chunks),
        maxOutputTokens: this.options.maxAnswerTokens,
      });
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      log.error({ event: "generation_failed", upstream_status: error.upstreamStatus, error: error.message });
      return finish("sources_only", {
        message: `${describeProviderFailure(error)} ${MESSAGES.modelUnavailable}`,
        sources: uncitedSources,
        mode,
      });
    }

    const logGenerated = (outcome: string, extra: Record<string, unknown> = {}) =>
      log.info({
        event: "generated",
        outcome,
        model: this.chat.model,
        finish_reason: completion.finishReason,
        input_tokens: completion.inputTokens,
        output_tokens: completion.outputTokens,
        duration_ms: elapsedMs(generationStartedAt),
        ...extra,
      });

    if (completion.text === "") {
      // An HTTP 200 that is still unusable (safety refusal, or the whole budget spent on reasoning).
      logGenerated("empty");
      return finish("sources_only", { message: MESSAGES.emptyAnswer, sources: uncitedSources, mode });
    }
    if (isNoAnswer(completion.text)) {
      logGenerated("no_answer");
      return finish("no_answer", { message: MESSAGES.notInSources, sources: uncitedSources, mode });
    }

    const check = checkCitations(completion.text, chunks.length);
    const warnings: AnswerWarning[] = [];
    if (check.cited.length === 0) warnings.push("uncited");
    if (completion.finishReason === "length") warnings.push("truncated");
    logGenerated("answered", {
      cited_chunk_ids: check.cited.map((marker) => chunks[marker - 1]?.chunk_id),
      invalid_markers: check.invalid,
      warnings,
    });

    const sources = uncitedSources.map((source) => ({ ...source, cited: check.cited.includes(source.marker) }));
    return finish("answered", { answer: check.answer, warnings, sources, mode });
  }
}
