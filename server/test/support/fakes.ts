import { ProviderError } from "../../src/errors.js";
import type { ChatProvider, ChatRequest, ChatResult, EmbeddingProvider } from "../../src/providers/types.js";
import { normalize } from "../../src/retrieval/vectorMath.js";

const DIMENSIONS = 64;

/**
 * Deterministic stand-in for an embedding model: each word adds 1 to a slot chosen by a hash
 * of the word. Texts that share words get similar vectors, which is enough to test ranking
 * without a network call.
 */
export class FakeEmbedder implements EmbeddingProvider {
  readonly model = "fake-embedding";
  failing = false;
  documentCalls = 0;

  async embedDocuments(texts: string[]): Promise<Float32Array[]> {
    this.documentCalls += 1;
    if (this.failing) throw new ProviderError("embed", "fake embedding outage", 503);
    return texts.map(embedWords);
  }

  async embedQuery(text: string): Promise<Float32Array> {
    if (this.failing) throw new ProviderError("embed", "fake embedding outage", 503);
    return embedWords(text);
  }
}

function embedWords(text: string): Float32Array {
  const vector = new Float32Array(DIMENSIONS);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) % 100_003;
    vector[hash % DIMENSIONS] = (vector[hash % DIMENSIONS] ?? 0) + 1;
  }
  return normalize(vector);
}

/** A chat model whose reply each test scripts. Records every request it was sent. */
export class FakeChat implements ChatProvider {
  readonly model = "fake-chat";
  readonly requests: ChatRequest[] = [];
  reply: string | Error = "NO_ANSWER";
  finishReason = "stop";

  async complete(request: ChatRequest): Promise<ChatResult> {
    this.requests.push(request);
    if (this.reply instanceof Error) throw this.reply;
    return { text: this.reply, finishReason: this.finishReason, inputTokens: 10, outputTokens: 5 };
  }
}
