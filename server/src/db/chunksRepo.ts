import type { Db } from "./database.js";
import type { ItemType } from "./itemsRepo.js";

export interface NewChunk {
  chunkIndex: number;
  charStart: number;
  charEnd: number;
  text: string;
  embedding: Float32Array;
}

/** What the in-memory vector index needs for each chunk. */
export interface StoredVector {
  chunkId: number;
  itemId: string;
  embedding: Float32Array;
}

/** A chunk joined with the item fields needed to render it as a source. */
export interface ChunkWithItem {
  chunk_id: number;
  item_id: string;
  chunk_index: number;
  text: string;
  item_title: string;
  item_type: ItemType;
  source_url: string | null;
  item_created_at: string;
}

export interface KeywordHit {
  chunkId: number;
  itemId: string;
}

// SQLite stores the embedding as raw bytes: 4 bytes per dimension instead of ~20 as JSON text.
function toBlob(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

function fromBlob(blob: Buffer): Float32Array {
  // Copy: the Buffer may be a view into a shared pool with an unaligned offset.
  return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
}

/** All SQL that touches chunks, their vectors and the keyword index. */
export class ChunksRepo {
  constructor(private readonly db: Db) {}

  /** Deletes any previous chunks for the item, then inserts the new set. Returns the new chunk ids. */
  replaceForItem(itemId: string, chunks: NewChunk[], embeddingModel: string): number[] {
    this.db.prepare(`DELETE FROM chunks WHERE item_id = ?`).run(itemId);
    const insert = this.db.prepare(
      `INSERT INTO chunks (item_id, chunk_index, char_start, char_end, text, embedding, embedding_model, embedding_dim)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    return chunks.map((chunk) => {
      const result = insert.run(
        itemId,
        chunk.chunkIndex,
        chunk.charStart,
        chunk.charEnd,
        chunk.text,
        toBlob(chunk.embedding),
        embeddingModel,
        chunk.embedding.length,
      );
      return Number(result.lastInsertRowid);
    });
  }

  /**
   * Vectors of every searchable chunk: item is ready AND the vector came from the model in use.
   * Vectors from another model live in a different coordinate system, so they are skipped
   * rather than silently ranked.
   */
  loadVectors(embeddingModel: string): StoredVector[] {
    const rows = this.db
      .prepare(
        `SELECT chunks.id AS chunk_id, chunks.item_id, chunks.embedding
         FROM chunks JOIN items ON items.id = chunks.item_id
         WHERE items.status = 'ready' AND chunks.embedding_model = ?`,
      )
      .all(embeddingModel) as Array<{ chunk_id: number; item_id: string; embedding: Buffer }>;
    return rows.map((row) => ({ chunkId: row.chunk_id, itemId: row.item_id, embedding: fromBlob(row.embedding) }));
  }

  countWithOtherModel(embeddingModel: string): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM chunks WHERE embedding_model <> ?`).get(embeddingModel);
    return (row as { n: number }).n;
  }

  /** Best keyword matches first (BM25). `matchExpression` must already be escaped for FTS5. */
  searchKeyword(matchExpression: string, limit: number): KeywordHit[] {
    const rows = this.db
      .prepare(
        `SELECT chunks.id AS chunk_id, chunks.item_id
         FROM chunks_fts
         JOIN chunks ON chunks.id = chunks_fts.rowid
         JOIN items ON items.id = chunks.item_id
         WHERE chunks_fts MATCH ? AND items.status = 'ready'
         ORDER BY bm25(chunks_fts) LIMIT ?`,
      )
      .all(matchExpression, limit) as Array<{ chunk_id: number; item_id: string }>;
    return rows.map((row) => ({ chunkId: row.chunk_id, itemId: row.item_id }));
  }

  findWithItems(chunkIds: number[]): ChunkWithItem[] {
    if (chunkIds.length === 0) return [];
    const placeholders = chunkIds.map(() => "?").join(", ");
    return this.db
      .prepare(
        `SELECT chunks.id AS chunk_id, chunks.item_id, chunks.chunk_index, chunks.text,
                items.title AS item_title, items.type AS item_type, items.source_url,
                items.created_at AS item_created_at
         FROM chunks JOIN items ON items.id = chunks.item_id
         WHERE chunks.id IN (${placeholders})`,
      )
      .all(...chunkIds) as ChunkWithItem[];
  }
}
