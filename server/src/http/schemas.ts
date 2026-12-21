import { z } from "zod";
import { LIMITS } from "../config.js";
import { validationError } from "../errors.js";
import type { ListCursor } from "../db/itemsRepo.js";

const noteSchema = z.strictObject({
  type: z.literal("note"),
  content: z
    .string()
    .trim()
    .min(1, "Note content must not be empty.")
    .max(LIMITS.noteMaxChars, `Note content must be at most ${LIMITS.noteMaxChars} characters.`),
  title: z.string().trim().min(1).max(LIMITS.titleMaxChars).optional(),
});

const urlSchema = z.strictObject({
  type: z.literal("url"),
  // Shape only. Whether the address may be fetched is decided by ingestion/urlPolicy.ts.
  url: z.string().trim().min(1, "URL must not be empty.").max(LIMITS.urlMaxChars),
});

/** A tagged union: `type` selects the variant, so errors only mention the fields of that variant. */
export const ingestSchema = z.discriminatedUnion("type", [noteSchema, urlSchema]);

export const querySchema = z.strictObject({
  question: z
    .string()
    .trim()
    .min(1, "Question must not be empty.")
    .max(LIMITS.questionMaxChars, `Question must be at most ${LIMITS.questionMaxChars} characters.`),
  top_k: z.number().int().min(1).max(20).optional(),
});

export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(LIMITS.listMax).default(LIMITS.listDefault),
  cursor: z.string().min(1).optional(),
});

/** Parses input with a schema, or throws a 422 that lists every field problem. */
export function parseWith<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const fieldErrors = result.error.issues.map((issue) => ({
    path: issue.path.join(".") || "(body)",
    message: issue.message,
  }));
  throw validationError("The request has invalid or missing fields.", fieldErrors);
}

// The cursor is opaque to clients: base64url of the last row's sort key.
export function encodeCursor(cursor: ListCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt, cursor.id])).toString("base64url");
}

export function decodeCursor(encoded: string): ListCursor {
  try {
    const [createdAt, id] = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown[];
    if (typeof createdAt === "string" && typeof id === "string") return { createdAt, id };
  } catch {
    // fall through to the validation error
  }
  throw validationError("The cursor is not valid.", [{ path: "cursor", message: "Use the next_cursor value from a previous response." }]);
}
