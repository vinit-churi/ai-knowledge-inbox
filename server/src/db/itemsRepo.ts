import type { Db } from "./database.js";

export type ItemType = "note" | "url";
export type ItemStatus = "pending" | "ready" | "failed";

export interface ItemRow {
  id: string;
  type: ItemType;
  title: string;
  source_url: string | null;
  content: string | null;
  dedupe_key: string;
  status: ItemStatus;
  error_code: string | null;
  error_message: string | null;
  truncated: number;
  created_at: string;
  updated_at: string;
}

/** An item plus how many chunks it has, which the list view shows. */
export interface ItemWithChunkCount extends ItemRow {
  chunk_count: number;
}

export interface NewItem {
  id: string;
  type: ItemType;
  title: string;
  sourceUrl: string | null;
  content: string | null;
  dedupeKey: string;
}

export interface ListCursor {
  createdAt: string;
  id: string;
}

const SELECT_WITH_COUNT = `
  SELECT items.*, (SELECT COUNT(*) FROM chunks WHERE chunks.item_id = items.id) AS chunk_count
  FROM items`;

/** All SQL that touches the items table. */
export class ItemsRepo {
  constructor(private readonly db: Db) {}

  insertPending(item: NewItem): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO items (id, type, title, source_url, content, dedupe_key, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(item.id, item.type, item.title, item.sourceUrl, item.content, item.dedupeKey, now, now);
  }

  findById(id: string): ItemWithChunkCount | undefined {
    return this.db.prepare(`${SELECT_WITH_COUNT} WHERE items.id = ?`).get(id) as ItemWithChunkCount | undefined;
  }

  findByDedupeKey(dedupeKey: string): ItemWithChunkCount | undefined {
    return this.db.prepare(`${SELECT_WITH_COUNT} WHERE items.dedupe_key = ?`).get(dedupeKey) as
      | ItemWithChunkCount
      | undefined;
  }

  /** Newest first. Keyset pagination: the cursor is the (created_at, id) of the last row seen. */
  list(limit: number, after?: ListCursor): ItemWithChunkCount[] {
    if (after) {
      return this.db
        .prepare(
          `${SELECT_WITH_COUNT} WHERE (items.created_at, items.id) < (?, ?)
           ORDER BY items.created_at DESC, items.id DESC LIMIT ?`,
        )
        .all(after.createdAt, after.id, limit) as ItemWithChunkCount[];
    }
    return this.db
      .prepare(`${SELECT_WITH_COUNT} ORDER BY items.created_at DESC, items.id DESC LIMIT ?`)
      .all(limit) as ItemWithChunkCount[];
  }

  listPendingIds(): string[] {
    const rows = this.db.prepare(`SELECT id FROM items WHERE status = 'pending' ORDER BY created_at`).all();
    return (rows as Array<{ id: string }>).map((row) => row.id);
  }

  countReady(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM items WHERE status = 'ready'`).get() as { n: number };
    return row.n;
  }

  markPending(id: string): void {
    this.db
      .prepare(`UPDATE items SET status = 'pending', error_code = NULL, error_message = NULL, updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
  }

  markFailed(id: string, errorCode: string, errorMessage: string): void {
    this.db
      .prepare(`UPDATE items SET status = 'failed', error_code = ?, error_message = ?, updated_at = ? WHERE id = ?`)
      .run(errorCode, errorMessage, new Date().toISOString(), id);
  }

  /** Called inside the same transaction that writes the item's chunks. */
  markReady(id: string, fields: { title: string; content: string; truncated: boolean }): void {
    this.db
      .prepare(
        `UPDATE items SET status = 'ready', title = ?, content = ?, truncated = ?,
                error_code = NULL, error_message = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(fields.title, fields.content, fields.truncated ? 1 : 0, new Date().toISOString(), id);
  }

  /** Returns false if the item did not exist. Chunks go with it (ON DELETE CASCADE). */
  delete(id: string): boolean {
    return this.db.prepare(`DELETE FROM items WHERE id = ?`).run(id).changes > 0;
  }
}
