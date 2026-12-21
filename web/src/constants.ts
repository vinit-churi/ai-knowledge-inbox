export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? "/api";

export const POLL_INTERVAL_MS = 1500;
export const ITEMS_LIMIT = 100;

// Mirrors of the server's limits. They only save a round trip; the server stays the authority.
export const NOTE_MAX_CHARS = 20_000;
export const TITLE_MAX_CHARS = 200;
export const URL_MAX_CHARS = 2_048;
export const QUESTION_MAX_CHARS = 1_000;

// How long the source card stays highlighted after clicking a [n] marker.
export const HIGHLIGHT_MS = 1500;
