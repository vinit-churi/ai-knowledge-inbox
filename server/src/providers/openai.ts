import OpenAI from "openai";
import { ProviderError } from "../errors.js";
import { normalize } from "../retrieval/vectorMath.js";
import type { ChatProvider, ChatRequest, ChatResult, EmbeddingProvider } from "./types.js";

export interface OpenAIProviderOptions {
  apiKey: string;
  /** Any OpenAI-compatible endpoint (Gemini, Ollama, OpenRouter...). Omit for api.openai.com. */
  baseUrl?: string;
  timeoutMs: number;
}

/** The API accepts many inputs per request; batching keeps one request comfortably small. */
const EMBEDDING_BATCH_SIZE = 64;

/**
 * The SDK already retries 429, 5xx and timeouts twice with backoff, so there is no second
 * retry loop here: stacking them would multiply the wait for a user-facing request.
 */
export function createOpenAIClient(options: OpenAIProviderOptions): OpenAI {
  return new OpenAI({ apiKey: options.apiKey, baseURL: options.baseUrl, timeout: options.timeoutMs, maxRetries: 2 });
}

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly client: OpenAI,
    readonly model: string,
  ) {}

  async embedDocuments(texts: string[]): Promise<Float32Array[]> {
    const vectors: Float32Array[] = [];
    for (let offset = 0; offset < texts.length; offset += EMBEDDING_BATCH_SIZE) {
      vectors.push(...(await this.embedBatch(texts.slice(offset, offset + EMBEDDING_BATCH_SIZE))));
    }
    return vectors;
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const [vector] = await this.embedBatch([text]);
    if (!vector) throw new ProviderError("embed", "The embedding provider returned no vector.");
    return vector;
  }

  private async embedBatch(texts: string[]): Promise<Float32Array[]> {
    try {
      const response = await this.client.embeddings.create({ model: this.model, input: texts, encoding_format: "float" });
      if (response.data.length !== texts.length) {
        throw new ProviderError("embed", `Expected ${texts.length} vectors, received ${response.data.length}.`);
      }
      // Results carry an index; do not rely on response order. Normalise so cosine = dot product.
      return [...response.data]
        .sort((a, b) => a.index - b.index)
        .map((entry) => normalize(Float32Array.from(entry.embedding)));
    } catch (error) {
      throw toProviderError("embed", error);
    }
  }
}

export class OpenAIChatProvider implements ChatProvider {
  constructor(
    private readonly client: OpenAI,
    readonly model: string,
  ) {}

  async complete(request: ChatRequest): Promise<ChatResult> {
    try {
      // No temperature: current models either ignore or reject non-default sampling settings.
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.user },
        ],
        max_completion_tokens: request.maxOutputTokens,
      });
      const choice = response.choices[0];
      return {
        text: choice?.message?.content?.trim() ?? "",
        finishReason: choice?.finish_reason ?? "unknown",
        inputTokens: response.usage?.prompt_tokens ?? null,
        outputTokens: response.usage?.completion_tokens ?? null,
      };
    } catch (error) {
      throw toProviderError("chat", error);
    }
  }
}

function toProviderError(operation: "embed" | "chat", error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof OpenAI.APIError) {
    // The provider's message can describe the request but never contains our key.
    return new ProviderError(operation, error.message, error.status);
  }
  return new ProviderError(operation, error instanceof Error ? error.message : "Unknown provider failure");
}
