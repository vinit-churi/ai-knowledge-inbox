import type { ItemsRepo, ItemWithChunkCount, ListCursor } from "../db/itemsRepo.js";
import { notFound } from "../errors.js";
import type { VectorIndex } from "../retrieval/vectorIndex.js";

export interface ItemPage {
  items: ItemWithChunkCount[];
  /** Cursor for the next page, or null when this is the last one. */
  next: ListCursor | null;
}

/** Reading and deleting saved items. */
export class ItemsService {
  constructor(
    private readonly items: ItemsRepo,
    private readonly vectorIndex: VectorIndex,
  ) {}

  list(limit: number, after?: ListCursor): ItemPage {
    // Ask for one extra row: its presence says whether another page exists.
    const rows = this.items.list(limit + 1, after);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items, next: rows.length > limit && last ? { createdAt: last.created_at, id: last.id } : null };
  }

  get(id: string): ItemWithChunkCount {
    const item = this.items.findById(id);
    if (!item) throw notFound(`Item ${id}`);
    return item;
  }

  delete(id: string): void {
    // The row delete cascades to chunks and the keyword index; the vector cache is ours to clear.
    if (!this.items.delete(id)) throw notFound(`Item ${id}`);
    this.vectorIndex.removeItem(id);
  }
}
