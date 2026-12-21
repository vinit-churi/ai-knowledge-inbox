/**
 * The two things the app needs from an AI provider. Everything else in the codebase depends
 * on these interfaces, so tests use deterministic fakes and a provider swap touches one file.
 */
export interface EmbeddingProvider {
  /** Stored beside every vector: vectors from different models cannot be compared. */
  readonly model: string;
  /**
   * Documents and queries are separate methods because many embedding models want to be told
   * which one they are getting. OpenAI's does not, but the seam is here so it cannot be forgotten.
   * Returned vectors are unit length.
   */
  embedDocuments(texts: string[]): Promise<Float32Array[]>;
  embedQuery(text: string): Promise<Float32Array>;
}

export interface ChatRequest {
  system: string;
  user: string;
  maxOutputTokens: number;
}

export interface ChatResult {
  text: string;
  /** "stop" for a complete answer, "length" when cut off at the token limit. */
  finishReason: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface ChatProvider {
  readonly model: string;
  complete(request: ChatRequest): Promise<ChatResult>;
}
