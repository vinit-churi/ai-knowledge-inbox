/**
 * Domain errors. Services throw these; only the HTTP error handler knows how to turn them
 * into a response, so services never import Express.
 */
export interface FieldError {
  path: string;
  message: string;
}

export class AppError extends Error {
  constructor(
    readonly status: number,
    /** Stable machine-readable code, e.g. "validation_failed". Clients branch on this, not on text. */
    readonly code: string,
    /** Short human summary of the error class (RFC 9457 "title"). */
    readonly title: string,
    /** What went wrong this time, safe to show to a user (RFC 9457 "detail"). */
    readonly detail: string,
    readonly fieldErrors?: FieldError[],
  ) {
    super(detail);
    this.name = "AppError";
  }
}

export const validationError = (detail: string, fieldErrors?: FieldError[]) =>
  new AppError(422, "validation_failed", "Request validation failed", detail, fieldErrors);

export const notFound = (what: string) => new AppError(404, "not_found", "Not found", `${what} was not found.`);

/**
 * A failure while ingesting one item. It is not an HTTP error: ingestion runs after the 202
 * response, so the failure is recorded on the item row (status "failed" + code + message).
 */
export type IngestErrorCode =
  | "url_not_allowed"
  | "fetch_failed"
  | "fetch_timeout"
  | "too_large"
  | "unsupported_content_type"
  | "empty_content"
  | "embedding_failed"
  | "interrupted"
  | "internal_error";

export class IngestError extends Error {
  constructor(
    readonly code: IngestErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "IngestError";
  }
}

/** A failed call to the embedding or chat provider, after the SDK's own retries are exhausted. */
export class ProviderError extends Error {
  constructor(
    readonly operation: "embed" | "chat",
    message: string,
    readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/**
 * A user-safe sentence for a provider failure. Configuration mistakes (wrong key, unknown
 * model) get a specific message because they are the likeliest cause on a fresh setup and
 * "try again later" would send the reader in the wrong direction.
 */
export function describeProviderFailure(error: ProviderError): string {
  switch (error.upstreamStatus) {
    case 401:
    case 403:
      return "The AI provider rejected the API key. Check OPENAI_API_KEY in .env.";
    case 404:
      return "The AI provider does not recognise the configured model. Check EMBEDDING_MODEL and CHAT_MODEL in .env.";
    case 429:
      return "The AI provider's rate limit or quota has been reached. Try again later.";
    default:
      return "The AI provider could not be reached. Try again shortly.";
  }
}
