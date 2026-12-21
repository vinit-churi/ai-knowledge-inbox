export type ItemStatus = "pending" | "ready" | "failed";
export type ItemType = "note" | "url";

export interface Item {
  id: string;
  type: ItemType;
  title: string;
  source_url: string | null;
  status: ItemStatus;
  error: { code: string; message: string } | null; // set when status === "failed"
  preview: string; // first ~240 chars of stored text; "" while a URL is pending
  chunk_count: number;
  truncated: boolean; // content was cut at the size cap
  created_at: string;
  updated_at: string;
}

export type IngestRequest =
  | { type: "note"; content: string; title?: string }
  | { type: "url"; url: string };

export interface IngestResponse {
  item: Item;
  duplicate: boolean;
}

export interface ItemsResponse {
  items: Item[];
  next_cursor: string | null;
}

export type QueryStatus = "answered" | "no_answer" | "sources_only";
export type QueryWarning = "uncited" | "truncated";

export interface Source {
  marker: number; // the n in [n]
  cited: boolean; // the answer actually cites this marker
  item_id: string;
  chunk_id: number;
  title: string;
  source_type: ItemType;
  source_url: string | null;
  snippet: string; // exact stored chunk text
  score: number | null; // cosine similarity, null in keyword_only mode
  saved_at: string;
}

export interface QueryMeta {
  request_id: string;
  retrieval_mode: "hybrid" | "keyword_only";
  chat_model: string;
  embedding_model: string;
  latency_ms: number;
}

export interface QueryResponse {
  status: QueryStatus;
  answer: string | null; // contains citation markers like [1] or [2][3]; null unless "answered"
  message: string | null; // explanation for no_answer / sources_only
  warnings: QueryWarning[];
  sources: Source[]; // every retrieved chunk, in rank order
  meta: QueryMeta;
}
