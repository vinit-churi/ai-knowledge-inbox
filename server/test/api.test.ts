import request from "supertest";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { ProviderError } from "../src/errors.js";
import { createTestApp, htmlPage } from "./support/testApp.js";

/** Saves a note and waits for background indexing to finish. */
async function saveNote(ctx: ReturnType<typeof createTestApp>, content: string, title?: string) {
  const response = await request(ctx.app).post("/ingest").send({ type: "note", content, title });
  await ctx.services.queue.onIdle();
  return response;
}

describe("POST /ingest", () => {
  it("accepts a note with 202, then indexes it in the background", async () => {
    const ctx = createTestApp();
    const response = await request(ctx.app).post("/ingest").send({ type: "note", content: "  The wifi password is tangerine-42.  " });

    expect(response.status).toBe(202);
    expect(response.headers.location).toBe(`/items/${response.body.item.id}`);
    expect(response.headers["x-request-id"]).toBeTruthy();
    expect(response.body.duplicate).toBe(false);
    expect(response.body.item).toMatchObject({
      type: "note",
      status: "pending",
      title: "The wifi password is tangerine-42.",
      preview: "The wifi password is tangerine-42.",
      source_url: null,
      error: null,
      chunk_count: 0,
      truncated: false,
    });

    await ctx.services.queue.onIdle();
    const stored = await request(ctx.app).get(`/items/${response.body.item.id}`);
    expect(stored.body.item).toMatchObject({ status: "ready", chunk_count: 1 });
  });

  it("returns the existing item with 200 when the same note is saved twice", async () => {
    const ctx = createTestApp();
    const first = await saveNote(ctx, "Same text");
    const second = await request(ctx.app).post("/ingest").send({ type: "note", content: "Same text\n" });

    expect(second.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.item.id).toBe(first.body.item.id);
    expect(ctx.embedder.documentCalls).toBe(1);
  });

  it("fetches a URL server-side, extracts the article and uses the page title", async () => {
    const article = "Compost needs a balance of green and brown material to break down well. ".repeat(8);
    const ctx = createTestApp({
      fetchPage: async (url) =>
        htmlPage(url, `<html><head><title>Compost guide</title></head><body><nav>Menu</nav><article><h1>Compost guide</h1><p>${article}</p></article></body></html>`),
    });
    const response = await request(ctx.app).post("/ingest").send({ type: "url", url: "https://garden.example/compost?utm_source=mail#top" });
    expect(response.status).toBe(202);
    expect(response.body.item).toMatchObject({ type: "url", status: "pending", source_url: "https://garden.example/compost", title: "garden.example" });

    await ctx.services.queue.onIdle();
    const stored = await request(ctx.app).get(`/items/${response.body.item.id}`);
    expect(stored.body.item).toMatchObject({ status: "ready", title: "Compost guide", chunk_count: 1 });
    expect(stored.body.item.preview).toContain("Compost needs a balance");
  });

  it("records a failed fetch on the item instead of failing the request, and retries on re-save", async () => {
    let attempts = 0;
    const text = "Readable content about tide tables and when to go rock pooling safely. ".repeat(6);
    const ctx = createTestApp({
      fetchPage: async (url) => {
        attempts += 1;
        if (attempts === 1) return htmlPage(url, `<html><body><div id="root"></div></body></html>`);
        return htmlPage(url, `<html><body><article><p>${text}</p></article></body></html>`);
      },
    });
    const first = await request(ctx.app).post("/ingest").send({ type: "url", url: "https://spa.example/tides" });
    await ctx.services.queue.onIdle();
    const failed = await request(ctx.app).get(`/items/${first.body.item.id}`);
    expect(failed.body.item.status).toBe("failed");
    expect(failed.body.item.error.code).toBe("empty_content");
    expect(failed.body.item.error.message).toContain("Almost no readable text");

    const retry = await request(ctx.app).post("/ingest").send({ type: "url", url: "https://spa.example/tides" });
    expect(retry.status).toBe(202);
    expect(retry.body.item.id).toBe(first.body.item.id);
    await ctx.services.queue.onIdle();
    const ready = await request(ctx.app).get(`/items/${first.body.item.id}`);
    expect(ready.body.item).toMatchObject({ status: "ready", error: null });
  });

  it("marks the item failed and leaves no chunks behind when embedding fails", async () => {
    const ctx = createTestApp();
    ctx.embedder.failing = true;
    const response = await saveNote(ctx, "A note that cannot be embedded right now.");
    const stored = await request(ctx.app).get(`/items/${response.body.item.id}`);
    expect(stored.body.item).toMatchObject({
      status: "failed",
      chunk_count: 0,
      error: { code: "embedding_failed", message: "The AI provider could not be reached. Try again shortly. Save the item again to retry." },
    });
    expect(ctx.services.vectorIndex.size).toBe(0);
  });

  it.each([
    ["an empty note", { type: "note", content: "   " }, "content"],
    ["a missing type", { content: "hello" }, "type"],
    ["an unknown field", { type: "note", content: "hello", colour: "red" }, "(body)"],
    ["an oversized note", { type: "note", content: "x".repeat(20_001) }, "content"],
    ["a URL item without a url", { type: "url" }, "url"],
  ])("rejects %s with 422 and a field error", async (_name, body, path) => {
    const response = await request(createTestApp().app).post("/ingest").send(body);
    expect(response.status).toBe(422);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.body).toMatchObject({ status: 422, code: "validation_failed", title: "Request validation failed" });
    expect(response.body.request_id).toBe(response.headers["x-request-id"]);
    expect(response.body.errors.map((error: { path: string }) => error.path)).toContain(path);
  });

  it.each([
    ["ftp://example.com/file", "Only http and https URLs can be saved."],
    ["http://localhost:5432/", "This URL points to a private or local network address, which the server will not fetch."],
    ["http://169.254.169.254/latest/meta-data/", "This URL points to a private or local network address, which the server will not fetch."],
    ["not a url", "This is not a valid URL."],
  ])("rejects the URL %s before fetching anything", async (url, detail) => {
    let fetched = false;
    const ctx = createTestApp({
      fetchPage: async (target) => {
        fetched = true;
        return htmlPage(target, "");
      },
    });
    const response = await request(ctx.app).post("/ingest").send({ type: "url", url });
    await ctx.services.queue.onIdle();
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "url_not_allowed", detail, errors: [{ path: "url", message: detail }] });
    expect(fetched).toBe(false);
    expect((await request(ctx.app).get("/items")).body.items).toEqual([]);
  });

  it("answers malformed JSON with 400, a non-JSON body with 415 and an oversized body with 413", async () => {
    const { app } = createTestApp();
    const malformed = await request(app).post("/ingest").set("content-type", "application/json").send('{"type": "note", ');
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("invalid_json");

    const form = await request(app).post("/ingest").type("form").send({ type: "note", content: "hi" });
    expect(form.status).toBe(415);
    expect(form.body.code).toBe("unsupported_media_type");

    const huge = await request(app).post("/ingest").send({ type: "note", content: "x".repeat(150_000) });
    expect(huge.status).toBe(413);
    expect(huge.body.code).toBe("payload_too_large");
  });
});

describe("GET /items and DELETE /items/:id", () => {
  it("lists newest first and pages with an opaque cursor", async () => {
    const ctx = createTestApp();
    for (const name of ["one", "two", "three"]) {
      await saveNote(ctx, `Note number ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 2)); // distinct created_at timestamps
    }
    const firstPage = await request(ctx.app).get("/items?limit=2");
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.items.map((item: { title: string }) => item.title)).toEqual(["Note number three", "Note number two"]);
    expect(firstPage.body.next_cursor).toEqual(expect.any(String));

    const secondPage = await request(ctx.app).get(`/items?limit=2&cursor=${firstPage.body.next_cursor}`);
    expect(secondPage.body.items.map((item: { title: string }) => item.title)).toEqual(["Note number one"]);
    expect(secondPage.body.next_cursor).toBeNull();
  });

  it("rejects a bad limit or cursor with 422", async () => {
    const { app } = createTestApp();
    expect((await request(app).get("/items?limit=0")).status).toBe(422);
    expect((await request(app).get("/items?limit=abc")).status).toBe(422);
    expect((await request(app).get("/items?cursor=garbage")).body.code).toBe("validation_failed");
  });

  it("returns 404 problem details for an unknown item and an unknown route", async () => {
    const { app } = createTestApp();
    const item = await request(app).get("/items/does-not-exist");
    expect(item.status).toBe(404);
    expect(item.body).toMatchObject({ code: "not_found", status: 404 });
    const route = await request(app).get("/nope");
    expect(route.body).toMatchObject({ code: "route_not_found", status: 404 });
    expect((await request(app).delete("/items/does-not-exist")).status).toBe(404);
  });

  it("deletes an item and everything derived from it, so it can no longer be retrieved", async () => {
    const ctx = createTestApp();
    const saved = await saveNote(ctx, "The garage door code is 4471.");
    ctx.chat.reply = "The code is 4471 [1].";

    expect((await request(ctx.app).delete(`/items/${saved.body.item.id}`)).status).toBe(204);
    expect(ctx.services.vectorIndex.size).toBe(0);
    expect(ctx.db.prepare("SELECT COUNT(*) AS n FROM chunks").get()).toEqual({ n: 0 });
    expect(ctx.db.prepare("SELECT COUNT(*) AS n FROM chunks_fts WHERE chunks_fts MATCH 'garage'").get()).toEqual({ n: 0 });

    const answer = await request(ctx.app).post("/query").send({ question: "What is the garage door code?" });
    expect(answer.body.status).toBe("no_answer");
    expect(ctx.chat.requests).toHaveLength(0);
  });
});

describe("POST /query", () => {
  async function inboxWithNotes() {
    const ctx = createTestApp();
    await saveNote(ctx, "The wifi password at the cabin is tangerine-42.", "Cabin wifi");
    await saveNote(ctx, "Sourdough starter: feed with equal parts flour and water every morning.", "Sourdough");
    await saveNote(ctx, "Dentist appointment is on 14 March at 9:30 with Dr. Rao.", "Dentist");
    return ctx;
  }

  it("answers from the saved notes and returns the cited source with its stored text", async () => {
    const ctx = await inboxWithNotes();
    ctx.chat.reply = "The cabin wifi password is tangerine-42 [1].";
    const response = await request(ctx.app).post("/query").send({ question: "What is the wifi password at the cabin?" });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("answered");
    expect(response.body.answer).toBe("The cabin wifi password is tangerine-42 [1].");
    expect(response.body.warnings).toEqual([]);
    expect(response.body.sources[0]).toMatchObject({
      marker: 1,
      cited: true,
      title: "Cabin wifi",
      source_type: "note",
      snippet: "The wifi password at the cabin is tangerine-42.",
    });
    expect(response.body.sources.slice(1).every((source: { cited: boolean }) => !source.cited)).toBe(true);
    expect(response.body.meta).toMatchObject({
      request_id: response.headers["x-request-id"],
      retrieval_mode: "hybrid",
      chat_model: "fake-chat",
      embedding_model: "fake-embedding",
    });

    // The prompt carries the retrieved text as source 1 and ends with the question.
    const prompt = ctx.chat.requests[0]?.user ?? "";
    expect(prompt).toContain('<source id="1" title="Cabin wifi"');
    expect(prompt.endsWith("Question: What is the wifi password at the cabin?")).toBe(true);
  });

  it("makes no provider call at all when nothing is saved", async () => {
    const ctx = createTestApp();
    const response = await request(ctx.app).post("/query").send({ question: "Anything?" });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "no_answer", answer: null, sources: [] });
    expect(response.body.message).toContain("Nothing in your inbox");
    expect(ctx.chat.requests).toHaveLength(0);
  });

  it("reports no_answer, with the closest passages, when the model says the sources do not cover it", async () => {
    const ctx = await inboxWithNotes();
    ctx.chat.reply = "NO_ANSWER";
    const response = await request(ctx.app).post("/query").send({ question: "Who won the 1998 world cup?" });
    expect(response.body.status).toBe("no_answer");
    expect(response.body.answer).toBeNull();
    expect(response.body.message).toBe("I couldn't find this in your saved items.");
    expect(response.body.sources.length).toBeGreaterThan(0);
    expect(response.body.sources.every((source: { cited: boolean }) => !source.cited)).toBe(true);
  });

  it("strips citation markers that point at nothing and flags an answer with no valid citation", async () => {
    const ctx = await inboxWithNotes();
    ctx.chat.reply = "The password is tangerine-42 [9].";
    const response = await request(ctx.app).post("/query").send({ question: "wifi password?" });
    expect(response.body.status).toBe("answered");
    expect(response.body.answer).toBe("The password is tangerine-42.");
    expect(response.body.warnings).toEqual(["uncited"]);
  });

  it("flags an answer that was cut off at the token limit", async () => {
    const ctx = await inboxWithNotes();
    ctx.chat.reply = "The password is tangerine [1] and";
    ctx.chat.finishReason = "length";
    const response = await request(ctx.app).post("/query").send({ question: "wifi password?" });
    expect(response.body.warnings).toEqual(["truncated"]);
  });

  it("falls back to sources only when the language model fails after retrieval succeeded", async () => {
    const ctx = await inboxWithNotes();
    ctx.chat.reply = new ProviderError("chat", "upstream 503", 503);
    const response = await request(ctx.app).post("/query").send({ question: "When is the dentist appointment?" });
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("sources_only");
    expect(response.body.answer).toBeNull();
    expect(response.body.sources[0].title).toBe("Dentist");
  });

  it("names a rejected API key in the message, since that is a setup mistake the reader can fix", async () => {
    const ctx = await inboxWithNotes();
    ctx.chat.reply = new ProviderError("chat", "401 Incorrect API key provided: sk-secret", 401);
    const response = await request(ctx.app).post("/query").send({ question: "When is the dentist appointment?" });
    expect(response.body.status).toBe("sources_only");
    expect(response.body.message).toContain("rejected the API key");
    expect(JSON.stringify(response.body)).not.toContain("sk-secret");
  });

  it("degrades to keyword-only retrieval when the question cannot be embedded", async () => {
    const ctx = await inboxWithNotes();
    ctx.embedder.failing = true;
    ctx.chat.reply = "Feed it every morning [1].";
    const response = await request(ctx.app).post("/query").send({ question: "How do I feed the sourdough starter?" });
    expect(response.body.status).toBe("answered");
    expect(response.body.meta.retrieval_mode).toBe("keyword_only");
    expect(response.body.sources[0]).toMatchObject({ title: "Sourdough", score: null });
  });

  it("returns 502 when the question cannot be embedded and no keyword matches exist", async () => {
    const ctx = await inboxWithNotes();
    ctx.embedder.failing = true;
    const response = await request(ctx.app).post("/query").send({ question: "zzzz qqqq" });
    expect(response.status).toBe(502);
    expect(response.body).toMatchObject({ code: "provider_unavailable", status: 502 });
    expect(JSON.stringify(response.body)).not.toContain("fake embedding outage");
  });

  it("finds an exact identifier through the keyword half of hybrid search", async () => {
    const ctx = createTestApp();
    for (let i = 0; i < 8; i += 1) await saveNote(ctx, `Server maintenance log entry ${i}: restarted the queue worker after an error.`);
    await saveNote(ctx, "Printer fault ERR-4012 means the fuser unit needs replacing.", "Printer faults");
    ctx.chat.reply = "Replace the fuser [1].";
    const response = await request(ctx.app).post("/query").send({ question: "ERR-4012", top_k: 3 });
    expect(response.body.sources).toHaveLength(3);
    expect(response.body.sources.map((source: { title: string }) => source.title)).toContain("Printer faults");
  });

  it.each([
    ["an empty question", { question: "  " }],
    ["a missing question", {}],
    ["an over-long question", { question: "x".repeat(1_001) }],
    ["a top_k out of range", { question: "ok", top_k: 0 }],
    ["a top_k that is not an integer", { question: "ok", top_k: 2.5 }],
  ])("rejects %s with 422", async (_name, body) => {
    const response = await request(createTestApp().app).post("/query").send(body);
    expect(response.status).toBe(422);
    expect(response.body.code).toBe("validation_failed");
  });

  it("hides internal details behind a generic 500 that carries the request id", async () => {
    const ctx = await inboxWithNotes();
    ctx.chat.reply = new TypeError("secret internal detail");
    const response = await request(ctx.app).post("/query").set("X-Request-ID", "client-supplied-id-1").send({ question: "wifi?" });
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ code: "internal_error", request_id: "client-supplied-id-1" });
    expect(JSON.stringify(response.body)).not.toContain("secret internal detail");
  });
});

describe("restart", () => {
  it("re-queues items that were still pending and reloads vectors from the database", async () => {
    const db = openDatabase(":memory:");
    const first = createTestApp({ db });
    await saveNote(first, "The spare key is under the blue flowerpot.", "Spare key");
    // Simulate a crash mid-ingest: a row is pending, and the process that queued it is gone.
    db.prepare(
      `INSERT INTO items (id, type, title, content, dedupe_key, status, created_at, updated_at)
       VALUES ('stuck', 'note', 'Stuck', 'The alarm code is 9921.', 'note:stuck', 'pending', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    ).run();

    const second = createTestApp({ db }); // "restart": new services over the same database
    expect(second.services.vectorIndex.size).toBe(1);
    expect(second.services.ingest.resumePending()).toBe(1);
    await second.services.queue.onIdle();

    const stuck = await request(second.app).get("/items/stuck");
    expect(stuck.body.item.status).toBe("ready");
    expect(second.services.vectorIndex.size).toBe(2);
  });
});
