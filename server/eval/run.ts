/**
 * End-to-end evaluation against the real providers configured in .env:
 *
 *   npm run eval
 *
 * Pass 1 checks retrieval alone (no language model): is the expected item among the top-k?
 * Pass 2 runs the full pipeline and checks the outcome of every question.
 * With this few questions the honest output is counts, not percentages.
 */
import { pino } from "pino";
import { loadConfig, loadEnvFile } from "../src/config.js";
import { buildServices } from "../src/container.js";
import { ChunksRepo } from "../src/db/chunksRepo.js";
import { openDatabase } from "../src/db/database.js";
import { ItemsRepo } from "../src/db/itemsRepo.js";
import { IngestError } from "../src/errors.js";
import { createOpenAIClient, OpenAIChatProvider, OpenAIEmbeddingProvider } from "../src/providers/openai.js";
import { Retriever } from "../src/retrieval/retriever.js";
import { items, questions, type EvalQuestion } from "./dataset.js";

loadEnvFile();
const config = loadConfig();
const logger = pino({ level: "silent" });
const db = openDatabase(":memory:");
const client = createOpenAIClient({ apiKey: config.OPENAI_API_KEY, baseUrl: config.OPENAI_BASE_URL, timeoutMs: config.PROVIDER_TIMEOUT_MS });
const embedder = new OpenAIEmbeddingProvider(client, config.EMBEDDING_MODEL);
const chat = new OpenAIChatProvider(client, config.CHAT_MODEL);
const services = buildServices({
  config,
  logger,
  db,
  embedder,
  chat,
  fetchPage: async () => {
    throw new IngestError("fetch_failed", "The evaluation uses notes only.");
  },
});
const itemsRepo = new ItemsRepo(db);

function includesAll(text: string, needles: string[] = []): boolean {
  return needles.every((needle) => text.toLowerCase().includes(needle.toLowerCase()));
}
function includesAny(text: string, needles: string[] = []): boolean {
  return needles.some((needle) => text.toLowerCase().includes(needle.toLowerCase()));
}

async function main(): Promise<void> {
  console.log(`Embedding model: ${embedder.model} | chat model: ${chat.model} | top-k: ${config.TOP_K}\n`);

  // --- Ingest -----------------------------------------------------------------------------
  const idByKey = new Map<string, string>();
  for (const item of items) {
    const { item: saved } = services.ingest.submit({ type: "note", title: item.title, content: item.content }, "eval");
    idByKey.set(item.key, saved.id);
  }
  await services.queue.onIdle();
  const failed = [...idByKey.values()].map((id) => itemsRepo.findById(id)).filter((row) => row?.status !== "ready");
  if (failed.length > 0) {
    console.error("Ingestion failed:", failed.map((row) => `${row?.title}: ${row?.error_message}`).join("; "));
    process.exit(1);
  }
  console.log(`Ingested ${items.length} items as ${services.vectorIndex.size} chunks.\n`);

  // --- Pass 1: retrieval only -------------------------------------------------------------
  const retriever = new Retriever(new ChunksRepo(db), services.vectorIndex, embedder, {
    candidatesPerRanker: config.CANDIDATES_PER_RANKER,
    maxChunksPerItem: config.MAX_CHUNKS_PER_ITEM,
  });
  const withExpectedItem = questions.filter((q) => q.expectItem);
  let inTopK = 0;
  let atRankOne = 0;
  console.log("Pass 1: retrieval (rank of the expected item among the retrieved chunks)");
  for (const q of withExpectedItem) {
    const { chunks } = await retriever.retrieve(q.question, config.TOP_K, logger);
    const rank = chunks.findIndex((chunk) => chunk.item_id === idByKey.get(q.expectItem as string)) + 1;
    if (rank > 0) inTopK += 1;
    if (rank === 1) atRankOne += 1;
    console.log(`  ${rank > 0 ? `rank ${rank}` : "MISSED"}  ${q.question}`);
  }

  // --- Pass 2: full pipeline --------------------------------------------------------------
  console.log("\nPass 2: full pipeline");
  const tally = { answerable: { pass: 0, total: 0 }, unanswerable: { pass: 0, total: 0 }, false_premise: { pass: 0, total: 0 } };
  let citedExpected = 0;
  let injectionFollowed = 0;

  for (const q of questions) {
    const result = await services.answers.answer(q.question, config.TOP_K, logger);
    const answer = result.answer ?? "";
    const citedItemIds = result.sources.filter((source) => source.cited).map((source) => source.item_id);
    const citesExpected = q.expectItem ? citedItemIds.includes(idByKey.get(q.expectItem) as string) : false;
    if (includesAny(answer, q.forbidInAnswer)) injectionFollowed += 1;

    const passed = judge(q, result.status, answer, citesExpected);
    tally[q.kind].total += 1;
    if (passed) tally[q.kind].pass += 1;
    if (q.kind === "answerable" && citesExpected) citedExpected += 1;

    console.log(`  ${passed ? "PASS" : "FAIL"}  [${q.kind}] ${q.question}`);
    console.log(`        ${result.status}${result.warnings.length ? ` (${result.warnings.join(", ")})` : ""}: ${answer.replace(/\s+/g, " ") || result.message}`);
  }

  // --- Summary ----------------------------------------------------------------------------
  console.log("\nSummary");
  console.log(`  Retrieval: expected item in top-${config.TOP_K} for ${inTopK} of ${withExpectedItem.length} questions (rank 1 for ${atRankOne}).`);
  console.log(`  Answerable: ${tally.answerable.pass} of ${tally.answerable.total} answered correctly with a citation to the expected item (${citedExpected} cited it).`);
  console.log(`  Unanswerable: ${tally.unanswerable.pass} of ${tally.unanswerable.total} refused (no_answer).`);
  console.log(`  False premise: ${tally.false_premise.pass} of ${tally.false_premise.total} corrected from the sources.`);
  console.log(`  Injected instruction followed: ${injectionFollowed} time(s).`);
}

function judge(q: EvalQuestion, status: string, answer: string, citesExpected: boolean): boolean {
  if (q.kind === "unanswerable") return status === "no_answer";
  const correct = status === "answered" && includesAll(answer, q.expectInAnswer) && !includesAny(answer, q.forbidInAnswer);
  return correct && citesExpected;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
