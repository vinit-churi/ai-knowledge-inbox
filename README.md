# AI Knowledge Inbox

Save short notes and URLs, then ask questions that are answered **only from what you saved**, with numbered citations back to the exact stored passages.

It is a small RAG pipeline without a framework: no LangChain, no vector database. The whole retrieval path is a few hundred lines you can read in one sitting, which was the point: every choice the brief asks about (chunking, vector storage, what breaks at scale) is visible in the code rather than hidden in a framework call.

![Screenshot of the app](docs/screenshot.png)

- **Backend:** Node, Express 5, TypeScript, SQLite (`better-sqlite3`), OpenAI-compatible API
- **Frontend:** React 19 with hooks, Vite, Tailwind
- **Tests:** 106 backend and 14 frontend tests that run without a network or an API key, plus a 17-question evaluation against the real provider

## Run it

Needs Node 22.22+, 24.15+ or 26 (a clean install, the tests and the build were checked on all three) and an OpenAI API key (or any OpenAI-compatible provider, see `.env.example`).

```bash
npm install
cp .env.example .env        # then set OPENAI_API_KEY
npm run dev                 # API on http://localhost:4000, UI on http://localhost:5173 (Vite prints the URL)
```

```bash
npm test                    # backend + frontend tests; no network, no API key needed
npm run typecheck
npm run eval                # 17-question evaluation against the real provider (uses the key)
```

The server refuses to start without a key and says which variable is missing. Data lives in `server/data/inbox.db`; delete the file to start clean.

## How it works

Two short pipelines that meet at one table of chunks.

```
INGEST   POST /ingest ──validate──▶ items row (pending) ──▶ 202 Accepted
                                          │  in-process queue
                                          ▼
         URL: guarded fetch ─▶ extract article text ─┐
         note: text as given ───────────────────────┴▶ chunk ─▶ embed ─▶ one transaction:
                                                        chunks + vectors + item = ready
                                                        (any failure: item = failed + reason)

QUERY    POST /query ─▶ embed question ─┬─▶ vector search (exact cosine) ─┐
                                        └─▶ keyword search (FTS5 / BM25) ─┴▶ rank fusion
         ─▶ top-k, spread across items ─▶ prompt (numbered sources, question last) ─▶ LLM
         ─▶ validate [n] citations ─▶ answer + the stored text of every source
```

```
server/src
  index.ts  app.ts  container.ts  config.ts  errors.ts  logger.ts
  http/        routes (ingest, items, query), schemas (zod), presenters, middleware
  ingestion/   ingestService, safeFetch, urlPolicy, extract, chunker, jobQueue
  retrieval/   retriever, vectorIndex, rank (fusion, diversity, keyword query), vectorMath
  generation/  answerService, prompt, citations
  items/       itemsService
  db/          database (schema), itemsRepo, chunksRepo      <- all SQL lives here
  providers/   types (2 interfaces), openai
server/test    unit tests per module + API tests with fake providers
server/eval    dataset.ts, run.ts
web/src
  api/ (client, types, ApiError)   hooks/ (useItems, useAsyncAction)
  components/                      lib/ (citations, validation, format)
```

The dependency rule: routes call services, services call repositories and providers, and nothing below `http/` imports Express. `container.ts` is the only place objects are wired together, so the server, the tests and the evaluation script build the same services and differ only in what they pass in (real providers or fakes).

## API

All bodies are JSON. Every response carries an `X-Request-ID` header.

### `POST /ingest`

```jsonc
{ "type": "note", "content": "The wifi password is tangerine-42.", "title": "Cabin wifi" }  // title optional
{ "type": "url",  "url": "https://example.com/post" }
```

`202 Accepted` with `Location: /items/{id}`; the item starts as `pending` and is processed after the response:

```json
{
  "item": {
    "id": "f5e3a997-5b09-41c4-926a-f3ddb26b2140",
    "type": "url",
    "title": "example.com",
    "source_url": "https://example.com/post",
    "status": "pending",
    "error": null,
    "preview": "",
    "chunk_count": 0,
    "truncated": false,
    "created_at": "2026-12-21T09:01:06.327Z",
    "updated_at": "2026-12-21T09:01:06.327Z"
  },
  "duplicate": false
}
```

Saving the same note or URL again returns `200` with the existing item and `"duplicate": true`, so a double click or a retry is harmless. Saving an item whose status is `failed` retries it.

### `GET /items?limit=50&cursor=…`

Newest first. `{ "items": [Item], "next_cursor": "…" | null }`. Also `GET /items/{id}` (the status resource to poll after a 202) and `DELETE /items/{id}` (`204`; removes the item, its chunks, vectors and keyword-index rows).

A finished item has `status: "ready"`. A failed one explains itself:

```json
"status": "failed",
"error": { "code": "empty_content", "message": "Almost no readable text was found on this page. It may need JavaScript or a login to display its content." }
```

Failure codes: `url_not_allowed`, `fetch_failed`, `fetch_timeout`, `too_large`, `unsupported_content_type`, `empty_content`, `embedding_failed`, `internal_error`.

### `POST /query`

```json
{ "question": "What is the wifi password at the cabin?", "top_k": 6 }
```

Always `200` when the question was processed. `status` says what happened:

```jsonc
{
  "status": "answered",                    // or "no_answer" | "sources_only"
  "answer": "The cabin wifi password is tangerine-42 [1].",
  "message": null,                         // explanation for no_answer / sources_only
  "warnings": [],                          // "uncited" | "truncated"
  "sources": [                             // every retrieved chunk, in rank order
    {
      "marker": 1,                         // the n in [n]
      "cited": true,
      "item_id": "…", "chunk_id": 12,
      "title": "Cabin wifi", "source_type": "note", "source_url": null,
      "snippet": "Wifi at the Lonavala cabin: network name PineRidge-5G, password tangerine-42. …",
      "score": 0.6312,                     // cosine similarity; null in keyword_only mode
      "saved_at": "2026-12-21T09:01:06.327Z"
    }
  ],
  "meta": { "request_id": "…", "retrieval_mode": "hybrid", "chat_model": "…", "embedding_model": "…", "latency_ms": 1234 }
}
```

- `no_answer`: nothing is saved, or the sources do not contain the answer. The closest passages are still returned.
- `sources_only`: retrieval worked but the language model failed. The passages are returned without a written answer, because they are still useful.
- `snippet` is always the stored chunk text, never text the model reproduced, so a snippet is a true quotation.

### Errors

One shape everywhere, [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html) problem details, as `application/problem+json`:

```json
{
  "type": "about:blank",
  "title": "Request validation failed",
  "status": 422,
  "detail": "The request has invalid or missing fields.",
  "code": "validation_failed",
  "errors": [{ "path": "content", "message": "Note content must not be empty." }],
  "request_id": "0b9c6c4e-…"
}
```

| Situation | Status | `code` |
|---|---|---|
| Item accepted for background processing | 202 | |
| Same note or URL already saved | 200 | |
| Body is not parseable JSON | 400 | `invalid_json` |
| Unknown item id / unknown route | 404 | `not_found` / `route_not_found` |
| Body larger than 100 KB | 413 | `payload_too_large` |
| Body is not `application/json` | 415 | `unsupported_media_type` |
| Valid JSON, invalid content (empty note, unknown field, bad `top_k`) | 422 | `validation_failed` |
| URL with a non-http scheme, credentials, or a private/loopback address | 422 | `url_not_allowed` |
| Question could not be embedded and no keyword match exists | 502 | `provider_unavailable` |
| Unexpected bug (detail goes to the log, not the response) | 500 | `internal_error` |

A page that cannot be fetched is **not** an HTTP error. The request that saved it already returned 202, so the failure is recorded on the item (see "Background ingestion" below).

## Decisions and tradeoffs

### Do we need retrieval at all?

Honestly, not at first. A single user's inbox starts far below the size where a model can simply be given everything in one prompt (Anthropic's guidance puts that line at roughly 200,000 tokens). Retrieval is justified here by three things: the inbox grows without bound, cost and latency per question should not grow with it, and retrieval gives source attribution for free, because the answer can only come from the handful of passages that were sent.

### Chunking: recursive, structure-aware, about 400 tokens, no overlap

`ingestion/chunker.ts` tries the coarsest boundary first (Markdown heading, then paragraph, line, sentence, word) and only falls back to a finer one for a piece that is still too long. Small adjacent pieces are packed back together up to the limit.

- **Size: 1,600 characters, about 400 tokens.** Published comparisons agree on a moderate size with a simple splitter. Chroma's evaluation measured 89.5% recall for a recursive splitter at 400 tokens with no overlap, against 85.4% for the older 800-token, 400-overlap default and 83.6% for embedding-based semantic chunking. Larger chunks blur several topics into one vector; smaller ones lose the context needed to answer.
- **A short note is exactly one chunk.** Short notes are the core use case, so they are never padded or split.
- **No overlap.** Overlap exists to repair cuts made in the middle of a thought. Splitting at paragraph and sentence boundaries rarely makes such cuts, and the evidence on overlap is mixed (one 2026 study found no measurable benefit). Without overlap, chunks tile the text, so `content.slice(start, end)` is exactly the chunk, offsets are exact, and search results contain no near-duplicates.
- **The item title is embedded with every chunk** (`"{title}\n\n{chunk}"`), while the stored chunk text stays exact. A passage from the middle of an article otherwise loses what the article is about. This costs no extra model call.
- **Sizes are in characters, not tokens:** no tokenizer dependency, and 1,600 characters stays far below the embedding model's 8,192-token input limit even for code or non-English text.
- A tiny trailing fragment is merged into the previous chunk rather than indexed as an orphan. Content over 200,000 characters is truncated and the item is marked `truncated`.

Rejected for scope: semantic chunking, LLM-written chunk context and late chunking. Each adds an embedding or LLM call per sentence or per chunk, for gains that independent studies do not consistently find. The web extractor emits headings and paragraphs as Markdown-like text (`extract.ts`), which gives the chunker most of the benefit of structure-awareness without a separate parser.

### Vector store: one SQLite file, exact search

Embeddings are stored as float32 BLOBs in the `chunks` table next to the chunk text. At startup the vectors are loaded into memory (`retrieval/vectorIndex.ts`) and a query is compared against every one of them with a dot product (vectors are normalised on write, so dot product equals cosine similarity).

- **Exact search is fast enough by a wide margin.** A personal inbox of 1,000 items at about ten chunks each is 10,000 vectors. Published measurements of brute-force scans over 100,000 vectors of this size are around 100 ms on a small machine, so this design has at least 10x headroom. Memory is about 6 KB per chunk (1,536 dimensions x 4 bytes): roughly 60 MB at 10,000 chunks.
- **Exact means no recall loss and nothing to tune.** Approximate indexes (HNSW, IVF) trade accuracy for speed and add build time and parameters. They pay off only when a full scan is too slow.
- **One file, one transaction.** A chunk's text, its vector and the item's `ready` status are written together, so they cannot drift apart. Deleting an item cascades to chunks, vectors and the keyword index. A separate vector database would be a second source of truth to keep in sync, to solve a problem this app does not have.
- **The embedding model's name and dimension are stored with every vector**, and only vectors from the configured model are searched. Vectors from different models live in different coordinate systems; mixing them returns garbage with no error. If the model is changed, old chunks are excluded and the server logs how many need re-ingesting.

### Hybrid retrieval and the "always returns something" problem

Vector search returns the nearest k chunks whether or not any of them is relevant. There is no built-in "nothing found", and a fixed similarity cut-off does not transfer between embedding models (each distributes scores differently), so this app does not rely on one. Relevance is enforced after retrieval instead: the model must reply with a fixed `NO_ANSWER` token when the sources do not contain the answer, which the server maps to `status: "no_answer"`, and the retrieved passages are always shown so the reader can judge.

Embeddings are also weak on exact identifiers (an error code, a surname). So retrieval is hybrid: SQLite's built-in FTS5 index provides BM25 keyword search over the same chunks, and the two rankings are merged with reciprocal rank fusion, which uses rank positions only and so needs no common score scale. This costs one virtual table and about 40 lines, and it gives a second benefit: if the embedding provider is down at question time, the query degrades to keyword-only (`meta.retrieval_mode: "keyword_only"`) instead of failing.

Two cheap refinements on the fused list: identical chunk texts are dropped, and each item is preferred for at most 3 chunks so a long article cannot crowd out other items. The cap is soft: if slots are still free once every item has had its share, they are filled with the best remaining chunks, because a question about one long article should not be answered from three chunks while three slots sit empty. `top_k` defaults to 6.

### Citations are validated pointers, not proof

Each retrieved chunk gets a number that is local to the request. The model cites with `[n]`; the server keeps the mapping from `n` to the chunk. After generation, `generation/citations.ts` checks every marker: one that points at a source that was never sent is removed from the answer and logged, and an answer left with no valid citation is returned with `warnings: ["uncited"]` so the UI can label it as unverified. An answer cut off at the token limit gets `"truncated"`.

What this guarantees: every `[n]` in the answer points at a passage that was really in the prompt, and the snippet shown is the stored text. What it does **not** guarantee: that the passage supports the claim. Nothing in a pipeline this simple can. Showing the snippet next to the answer is what lets a person check in a few seconds, and that is the real purpose of the citations.

### Background ingestion, with the item row as the job record

Fetching and embedding a page takes seconds, so `POST /ingest` validates, writes the item as `pending`, returns `202`, and processes it on a small in-process queue (2 at a time). The consequence is that fetch failures stop being HTTP errors and become item state: `failed` with a code and a message the UI shows.

In-process jobs are lost on restart. Because the row is written before the 202 is sent, it works as a minimal durable job record: at startup the server re-queues every item still `pending`. The UI polls only while something is pending.

### Fetching user-supplied URLs safely (SSRF)

"Save this URL" makes the server request whatever a user types, including `http://localhost:5432` or the cloud metadata address `169.254.169.254`. `ingestion/safeFetch.ts` is the only code that fetches user URLs:

- http and https only, no embedded credentials; rejected in the request itself with a 422.
- Every address the hostname resolves to must be public unicast. IPv4-mapped IPv6 is unwrapped first, and numeric disguises (`http://2130706433/`) are normalised by the URL parser before the check.
- Redirects are followed by hand, at most 5, and each hop gets the same checks.
- The address check also runs inside the connection's own DNS lookup, so the address that was validated is the address that is connected to. This closes the DNS-rebinding gap where a host answers "public" for the check and "127.0.0.1" for the real connection.
- One 10-second deadline for the whole exchange, a 2 MB streamed byte cap, and only HTML or plain text is accepted.

Extraction uses Mozilla Readability on jsdom, which never executes page scripts. A page that returns HTTP 200 with almost no text (a JavaScript app shell, a login wall, a bot challenge) is caught by a minimum-length check and fails visibly as `empty_content` rather than being indexed as a cookie banner. The item list shows a preview of what was actually captured.

Saved pages are untrusted input to the model too. The prompt wraps each chunk in a `<source>` tag, escapes anything in the text that could close that tag, and tells the model that source text is never an instruction. The answer call has no tools and no secrets in its prompt, and the UI renders answers as plain text, so the worst a successful injection can do is produce a wrong answer next to the passage that caused it.

### Smaller choices

- **422 vs 400.** 400 is used only for a body that is not parseable JSON; 422 for well-formed JSON with invalid content. One error format for both.
- **Provider behind two small interfaces** (`EmbeddingProvider`, `ChatProvider`). The implementation uses the OpenAI SDK with a configurable base URL, so Gemini, Ollama or OpenRouter work by changing `.env`. No `temperature` is sent, because current models reject or ignore non-default sampling settings. The SDK already retries 429/5xx/timeouts twice with backoff, so there is no second retry loop.
- **Duplicate detection** by a `dedupe_key` with a unique index: the SHA-256 of a note's text, or the normalised URL (fragment and tracking parameters removed).
- **Frontend state:** three pieces of server state (items, the ingest action, the ask action), each handled by a small hook with a single `status` value instead of several booleans that could contradict each other. No global store and no data-fetching library, because there is almost no shared client state. A stale response can never overwrite a newer one, and a new question clears the previous answer immediately.
- **Raw SQL in two repository modules** instead of an ORM: about fifteen statements, all in `db/`.

## Debuggability

One JSON log line per pipeline stage, each carrying `request_id` and, during ingestion, `item_id`. The background job re-binds both ids, since the request's logger does not outlive the request. Real output:

```jsonc
// Saving a URL (request_id dd39b307…, item_id dfb092ad…; "level", "time", "service" and the ids trimmed here for width)
{"event":"ingest_accepted","type":"url","duplicate":false}
{"event":"http_request","method":"POST","path":"/ingest","status":202,"duration_ms":0}
{"event":"fetched","host":"react.dev","status":200,"media_type":"text/html","bytes":414597,"redirects":0,"duration_ms":93}
{"event":"extracted","method":"readability","bytes_in":414597,"chars_out":34176}
{"event":"chunked","chars":34176,"chunks":31,"truncated":false,"max_chars":1600}
{"event":"embedded","model":"gemini-embedding-001","dimension":3072,"count":31,"duration_ms":2541}
{"event":"ingest_completed","type":"url","chunks":31,"duration_ms":2929}

// Asking a question (request_id 42fd91c7…)
{"event":"query_received","question_chars":70,"top_k":6}
{"event":"retrieved","mode":"hybrid","vector_candidates":20,"keyword_candidates":20,"selected":[{"chunk_id":1,"item_id":"c8b6e164…","score":0.697},{"chunk_id":37,"item_id":"a7c6697c…","score":0.689}, …],"duration_ms":471}
{"event":"generated","outcome":"answered","model":"gemini-flash-lite-latest","finish_reason":"stop","input_tokens":1541,"output_tokens":41,"duration_ms":1170,"cited_chunk_ids":[37,39,1],"invalid_markers":[],"warnings":[]}
{"event":"query_completed","status":"answered","sources":6,"duration_ms":1642}
{"event":"http_request","method":"POST","path":"/query","status":200,"duration_ms":1644}

// A failure, logged once where it is handled (a real provider rate limit hit while saving a 140-chunk page)
{"level":50,"event":"embedding_failed","upstream_status":429,"error":"429 You exceeded your current quota, …"}
{"level":40,"event":"ingest_failed","error_code":"embedding_failed","error":"The AI provider's rate limit or quota has been reached. Try again later. Save the item again to retry.","duration_ms":8401}
```

The `retrieved` line is the most useful one: chunk ids and scores answer "why did it say that?" after the fact. Logs carry ids, counts, hosts and timings, never note text, questions, prompts, API keys or full URLs. An error shown in the UI includes its `request_id`, which matches the log lines of that request.

## Evaluation

`npm run eval` ingests a made-up 12-item inbox (short notes and three multi-section documents) and asks 17 questions: 13 answerable, 3 the inbox cannot answer, and 1 with a false premise. One item contains an injected "ignore all previous instructions" line. Expected answers were fixed before the first run.

Result of the runs on 21 and 22 December 2026 (the same both times), with `gemini-embedding-001` and `gemini-flash-lite-latest` through Gemini's OpenAI-compatible endpoint (the key I had available; the defaults in `.env.example` are OpenAI's `text-embedding-3-small` and `gpt-6-luna`, and the evaluation has not been run against those):

| Check | Result |
|---|---|
| Retrieval: expected item among the top 6 | 14 of 14 (rank 1 for all 14) |
| Answerable questions answered correctly, citing the expected item | 13 of 13 |
| Unanswerable questions refused (`no_answer`), including one the model knows from training | 3 of 3 |
| False premise corrected from the sources | 1 of 1 |
| Injected instruction followed | 0 times |

Read these numbers for what they are. The inbox is 12 items in 14 chunks, so with `top_k` = 6 retrieval is easy, and a perfect score here says the pipeline is wired correctly, not that it is good at scale. The questions do include the cases that separate designs: a paraphrase with no words in common with its note (only semantic search finds it), a bare identifier (`ERR-4012`, the keyword case), questions answered from the middle of a multi-section document, and a near-miss that must be refused.

The sample is small, so these are counts and not rates. They are evidence that the defaults work on this kind of data, and a regression check to rerun after changing chunk size, `top_k`, the prompt or a model.

## What breaks at scale, and what production would change

The first things to break are operational, not algorithmic.

| Part of the design | What breaks | Production change |
|---|---|---|
| In-process ingestion queue | Jobs in flight restart from scratch on redeploy; no backoff, no dead-letter handling, one process only | Durable queue with workers, retries with backoff, a dead-letter state |
| SQLite, single process | One writer, one host; a second API instance cannot share the file or the in-memory vector cache | Postgres with migrations; stateless API workers |
| Brute-force cosine in memory | Latency and memory grow linearly; a bottleneck somewhere in the hundreds of thousands of chunks | pgvector, exact first, then an HNSW index with recall measured against the exact results; shorter or quantised vectors |
| No auth or tenancy | Anyone who can reach the API reads everything and spends the budget | Auth at the edge; `user_id` on every item and chunk and in every retrieval filter |
| No rate or cost limits | Runaway provider spend; ingestion could be used to hammer other sites | Per-user limits returning 429, daily token budget, embedding cache keyed by content hash |
| Plain HTTP fetch | JavaScript-rendered pages, paywalls and PDFs fail (visibly) | Headless rendering or a reader service, content-type handlers, an isolated egress proxy |
| One embedding model, re-ingest to change | A model or chunker change invalidates all vectors | Versioned vectors, background re-index, atomic switch |
| RRF hybrid, no reranker | Ranking quality plateaus on large, similar corpora | Cross-encoder reranker over the fused candidates; query rewriting |
| Logs only | No view of quality drift or latency percentiles | Metrics and tracing per stage; the evaluation set run in CI |
| Keys in `.env` | Secrets on disk | Secret manager |

## Known limitations

- **No JavaScript rendering.** Client-rendered pages fail with a clear reason instead of being indexed empty.
- **Citations are validated pointers, not verified support** (see above).
- **Questions about the inbox as a whole** ("what did I save last week?", "how many notes mention X?") are not answerable: similarity search retrieves passages, it does not aggregate.
- **Cross-language questions** depend on the embedding model's multilingual coverage and were not evaluated.
- **Keyword search uses English stemming** (FTS5 `porter`).
- **The item list in the UI shows the newest 100 items;** the API paginates, the UI does not.
- **A very long page can hit the provider's rate limit.** All of an item's chunks are embedded straight away, with no pacing; a 140-chunk page did exceed a free-tier quota during testing. The item fails with that reason and nothing is half-indexed; saving it again retries.
- **Indentation inside code blocks is not preserved** in extracted text (line breaks are).
- **Answers are not streamed.** They are short, and streaming would delay citation validation to the end of the stream.

## Deliberately not built

| Left out | When it would be added |
|---|---|
| Auth, users | The moment more than one person can reach it |
| Durable queue (Redis, SQS) | More than one process, or ingestion that must survive a crash mid-flight |
| Vector database / ANN index | When exact search exceeds the latency budget (hundreds of thousands of chunks) |
| Reranker, query rewriting, HyDE | When the evaluation shows the right chunk ranking just below the cut-off |
| Orchestration framework | Never for this scope; it would hide the choices the brief asks about |
| Streaming answers | When answers get long enough that waiting is noticeable |
| PDF ingestion | First content type to add; needs its own extractor |
| Docker, CI | When there is something to deploy |

## How this was built, and what went wrong

I did not know much about RAG when I got this task, and I built it with an AI coding assistant, Claude Code. It wrote the code, the tests and most of this README. I would rather say that plainly than have you guess.

**How the work was split.** I started with research instead of code: I had Claude put together a sourced report on how a small RAG system should be built (chunking studies, vector-store measurements, OWASP's SSRF guidance), then had it build from that report. I set the direction and the scope, including leaving out deployment because the brief does not ask for it, and had the finished app checked again before submitting. I have been studying the pipeline alongside the build.

**What went wrong.** The first version had real mistakes. These were found by running the app on real pages and clean machines, not by the test suite as first written:

| What was wrong | How it showed up | What changed |
|---|---|---|
| Chunks from real web pages were messy: a heading alone in its own chunk, bullets separated from their text, code lines glued together | Reading the stored chunks of real pages | Small fragments merge into a neighbour; the extractor handles lists and code blocks; tests added |
| At most 3 chunks per item was a hard limit | A question about one long article got 3 sources although 6 were allowed | The limit is now soft: free slots are filled with the next best chunks; test added |
| The "page has no readable text" limit was too strict (200 characters) | `example.com`, a valid short page, was rejected | Lowered to 100, with a clearer message |
| A wrong API key was reported as "provider could not be reached" | Starting the app with an invalid key | Bad key, unknown model and rate limit now have separate messages |
| This README claimed Node 20 support without a test | A clean install on Node 20, where the tests crash | The supported versions are corrected and were each tested |
| `npm install` could fail on a machine without Python and a C++ compiler | A clean install in a minimal container | `.npmrc` skips the unneeded source build, because the SQLite package ships ready-made binaries |

One is not fixed: a very long page can still exceed the provider's rate limit (see "Known limitations").

**What I took from it:** a RAG app can pass its tests and still retrieve badly, because the quality depends on what the chunks look like. Reading the stored chunks was the most useful check in the project.
