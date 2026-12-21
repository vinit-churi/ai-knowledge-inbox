import { API_BASE_URL } from "../constants";
import { isAbortError } from "../lib/errors";
import { ApiError } from "./ApiError";
import type { IngestRequest, IngestResponse, ItemsResponse, QueryResponse } from "./types";

export { ApiError };

interface RequestOptions {
  method?: "GET" | "POST" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

// fetch only rejects on network failure, so HTTP errors are detected here via response.ok.
async function request<T>(path: string, { method = "GET", body, signal }: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error; // callers cancel on purpose; not a failure to report
    throw ApiError.network();
  }

  // 204 has no body; only callers that expect no body (delete) can reach this.
  if (response.status === 204) return undefined as T;

  const json = await readJson(response);
  if (!response.ok || json === null) throw ApiError.fromResponse(response.status, json);
  return json as T;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function ingest(payload: IngestRequest, signal?: AbortSignal): Promise<IngestResponse> {
  return request<IngestResponse>("/ingest", { method: "POST", body: payload, signal });
}

export function listItems(limit: number, signal?: AbortSignal): Promise<ItemsResponse> {
  return request<ItemsResponse>(`/items?limit=${limit}`, { signal });
}

export function deleteItem(id: string, signal?: AbortSignal): Promise<void> {
  return request<void>(`/items/${encodeURIComponent(id)}`, { method: "DELETE", signal });
}

export function ask(question: string, signal?: AbortSignal): Promise<QueryResponse> {
  return request<QueryResponse>("/query", { method: "POST", body: { question }, signal });
}
