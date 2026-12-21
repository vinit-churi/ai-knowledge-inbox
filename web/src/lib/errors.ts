export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
