import { createHash, randomUUID } from "node:crypto";
import type { ChunksRepo } from "../db/chunksRepo.js";
import type { Db } from "../db/database.js";
import type { ItemsRepo, ItemWithChunkCount } from "../db/itemsRepo.js";
import { AppError, describeProviderFailure, IngestError, ProviderError } from "../errors.js";
import { elapsedMs, type Logger } from "../logger.js";
import type { EmbeddingProvider } from "../providers/types.js";
import type { VectorIndex } from "../retrieval/vectorIndex.js";
import { chunkText, type ChunkOptions } from "./chunker.js";
import { extractReadableText } from "./extract.js";
import type { JobQueue } from "./jobQueue.js";
import type { PageFetcher } from "./safeFetch.js";
import { checkUrlSyntax, hostnameOf, normalizeUrl, type UrlProblem } from "./urlPolicy.js";

export type IngestInput = { type: "note"; content: string; title?: string } | { type: "url"; url: string };

export interface SubmitResult {
  item: ItemWithChunkCount;
  /** True when this note or URL was already saved and nothing new was queued. */
  duplicate: boolean;
}

export interface IngestOptions {
  chunking: ChunkOptions;
  maxContentChars: number;
  minExtractedChars: number;
}

const URL_PROBLEM_MESSAGES: Record<UrlProblem, string> = {
  invalid: "This is not a valid URL.",
  scheme: "Only http and https URLs can be saved.",
  credentials: "URLs that contain a username or password are not accepted.",
  private_address: "This URL points to a private or local network address, which the server will not fetch.",
};

const NOTE_TITLE_CHARS = 80;

/**
 * The ingestion pipeline. `submit` is the fast, synchronous part that runs inside the HTTP
 * request: validate, de-duplicate, write a `pending` row, queue the work. `process` is the
 * slow part that runs afterwards: fetch, extract, chunk, embed, store.
 *
 * Because the response has already been sent, a failure in `process` cannot be an HTTP error.
 * It becomes item state instead: status "failed" with a machine-readable code and a message.
 */
export class IngestService {
  constructor(
    private readonly db: Db,
    private readonly items: ItemsRepo,
    private readonly chunks: ChunksRepo,
    private readonly vectorIndex: VectorIndex,
    private readonly embedder: EmbeddingProvider,
    private readonly fetchPage: PageFetcher,
    private readonly queue: JobQueue,
    private readonly options: IngestOptions,
    private readonly logger: Logger,
  ) {}

  submit(input: IngestInput, requestId: string): SubmitResult {
    const draft = input.type === "note" ? this.draftNote(input) : this.draftUrl(input.url);

    // better-sqlite3 is synchronous and Node runs one request at a time between awaits, so
    // this find-then-insert cannot interleave with another request (a double click is safe).
    const existing = this.items.findByDedupeKey(draft.dedupeKey);
    if (existing && existing.status !== "failed") return { item: existing, duplicate: true };

    const id = existing?.id ?? randomUUID();
    if (existing) this.items.markPending(id); // saving a failed item again is how it is retried
    else this.items.insertPending({ id, ...draft });

    this.enqueue(id, requestId);
    return { item: this.items.findById(id) as ItemWithChunkCount, duplicate: false };
  }

  /**
   * Jobs live in this process's memory, so a restart loses the queue. The item row was written
   * before the 202 was sent, which makes it a durable job record: re-queue whatever is pending.
   */
  resumePending(): number {
    const ids = this.items.listPendingIds();
    for (const id of ids) this.enqueue(id, "startup");
    return ids.length;
  }

  private draftNote(input: { content: string; title?: string }) {
    const content = input.content.trim();
    return {
      type: "note" as const,
      title: input.title?.trim() || titleFromText(content),
      sourceUrl: null,
      content,
      dedupeKey: `note:${createHash("sha256").update(content).digest("hex")}`,
    };
  }

  private draftUrl(rawUrl: string) {
    const checked = checkUrlSyntax(rawUrl);
    if (!checked.ok) {
      const message = URL_PROBLEM_MESSAGES[checked.problem];
      throw new AppError(422, "url_not_allowed", "URL not allowed", message, [{ path: "url", message }]);
    }
    const normalized = normalizeUrl(checked.url);
    return {
      type: "url" as const,
      title: hostnameOf(checked.url), // replaced by the page's own title once it is fetched
      sourceUrl: normalized,
      content: null,
      dedupeKey: `url:${normalized}`,
    };
  }

  private enqueue(itemId: string, requestId: string): void {
    // The request's logger does not outlive the request, so the ids are bound again here.
    const log = this.logger.child({ request_id: requestId, item_id: itemId });
    this.queue.add(() => this.process(itemId, log));
  }

  /** Never throws: every outcome ends as `ready` or `failed` on the item row. */
  private async process(itemId: string, log: Logger): Promise<void> {
    const startedAt = performance.now();
    try {
      const item = this.items.findById(itemId);
      if (!item || item.status !== "pending") return; // deleted, or already handled

      const source = item.type === "url" ? await this.fetchAndExtract(item, log) : { title: item.title, text: item.content ?? "" };

      const truncated = source.text.length > this.options.maxContentChars;
      const content = truncated ? source.text.slice(0, this.options.maxContentChars) : source.text;

      const spans = chunkText(content, this.options.chunking);
      if (spans.length === 0) throw new IngestError("empty_content", "There is no text to index.");
      log.info({ event: "chunked", chars: content.length, chunks: spans.length, truncated, max_chars: this.options.chunking.maxChars });

      // The title is embedded with every chunk so a passage from the middle of an article
      // still carries what the article is about. The stored chunk text stays exact.
      const embedStartedAt = performance.now();
      const embeddings = await this.embedder
        .embedDocuments(spans.map((span) => `${source.title}\n\n${span.text}`))
        .catch((error: unknown) => {
          if (!(error instanceof ProviderError)) throw error;
          log.error({ event: "embedding_failed", upstream_status: error.upstreamStatus, error: error.message });
          throw new IngestError("embedding_failed", `${describeProviderFailure(error)} Save the item again to retry.`);
        });
      log.info({
        event: "embedded",
        model: this.embedder.model,
        dimension: embeddings[0]?.length ?? 0,
        count: embeddings.length,
        duration_ms: elapsedMs(embedStartedAt),
      });

      const newChunks = spans.map((span, index) => ({
        chunkIndex: index,
        charStart: span.start,
        charEnd: span.end,
        text: span.text,
        embedding: embeddings[index] as Float32Array,
      }));

      // One transaction: the item is never visible as "ready" with half its chunks.
      const chunkIds = this.db.transaction(() => {
        if (!this.items.findById(itemId)) return null; // deleted while it was being processed
        const ids = this.chunks.replaceForItem(itemId, newChunks, this.embedder.model);
        this.items.markReady(itemId, { title: source.title, content, truncated });
        return ids;
      })();
      if (!chunkIds) return;

      this.vectorIndex.replaceItem(
        itemId,
        chunkIds.map((chunkId, index) => ({ chunkId, itemId, embedding: newChunks[index]!.embedding })),
      );
      log.info({ event: "ingest_completed", type: item.type, chunks: chunkIds.length, duration_ms: elapsedMs(startedAt) });
    } catch (error) {
      const failure =
        error instanceof IngestError
          ? error
          : new IngestError("internal_error", "Something went wrong while processing this item.");
      // Logged once, here, at the boundary that handles it. Unexpected errors keep their stack.
      log.warn({
        event: "ingest_failed",
        error_code: failure.code,
        error: failure.message,
        ...(error instanceof IngestError ? {} : { err: error }),
        duration_ms: elapsedMs(startedAt),
      });
      this.items.markFailed(itemId, failure.code, failure.message);
    }
  }

  private async fetchAndExtract(item: ItemWithChunkCount, log: Logger): Promise<{ title: string; text: string }> {
    const fetchStartedAt = performance.now();
    const page = await this.fetchPage(item.source_url as string);
    log.info({
      event: "fetched",
      host: new URL(page.finalUrl).host, // host only: query strings can carry tokens
      status: page.status,
      media_type: page.mediaType,
      bytes: page.body.byteLength,
      redirects: page.redirects,
      duration_ms: elapsedMs(fetchStartedAt),
    });

    const extracted = extractReadableText(page, this.options.minExtractedChars);
    log.info({ event: "extracted", method: extracted.method, bytes_in: page.body.byteLength, chars_out: extracted.text.length });

    // Catches JavaScript-rendered pages, login walls and bot challenges that return HTTP 200
    // with almost no text, instead of silently indexing a cookie banner.
    if (extracted.text.length < this.options.minExtractedChars) {
      throw new IngestError(
        "empty_content",
        "Almost no readable text was found on this page. It may need JavaScript or a login to display its content.",
      );
    }
    return { title: extracted.title ?? item.title, text: extracted.text };
  }
}

function titleFromText(text: string): string {
  const firstLine = text.split("\n", 1)[0]?.trim() ?? "";
  return firstLine.length > NOTE_TITLE_CHARS ? `${firstLine.slice(0, NOTE_TITLE_CHARS - 1).trimEnd()}…` : firstLine;
}
