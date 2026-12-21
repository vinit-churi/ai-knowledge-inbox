import type { StoredVector } from "../db/chunksRepo.js";
import { dotProduct } from "./vectorMath.js";

export interface VectorHit {
  chunkId: number;
  itemId: string;
  /** Cosine similarity, -1..1. */
  score: number;
}

/**
 * Exact (brute-force) nearest-neighbour search over every stored vector.
 *
 * SQLite is the source of truth; this is a read cache of the vectors, loaded at startup and
 * updated when an item finishes indexing or is deleted. Comparing against every vector is
 * linear in the number of chunks, which is milliseconds at personal-inbox scale and needs no
 * index to build, tune or keep consistent (see README, "Vector store").
 */
export class VectorIndex {
  private entries: StoredVector[] = [];

  get size(): number {
    return this.entries.length;
  }

  load(vectors: StoredVector[]): void {
    this.entries = [...vectors];
  }

  replaceItem(itemId: string, vectors: StoredVector[]): void {
    this.removeItem(itemId);
    this.entries.push(...vectors);
  }

  removeItem(itemId: string): void {
    this.entries = this.entries.filter((entry) => entry.itemId !== itemId);
  }

  /** The `limit` most similar chunks, best first. Always returns the nearest ones, relevant or not. */
  search(query: Float32Array, limit: number): VectorHit[] {
    return this.scoreAll(query)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  /** Similarity for specific chunks (used to show a score for chunks found by keyword only). */
  scoresFor(query: Float32Array, chunkIds: number[]): Map<number, number> {
    const wanted = new Set(chunkIds);
    const scores = new Map<number, number>();
    for (const hit of this.scoreAll(query)) {
      if (wanted.has(hit.chunkId)) scores.set(hit.chunkId, hit.score);
    }
    return scores;
  }

  private scoreAll(query: Float32Array): VectorHit[] {
    const hits: VectorHit[] = [];
    for (const entry of this.entries) {
      // A different length means a different model or setting produced it: not comparable.
      if (entry.embedding.length !== query.length) continue;
      hits.push({ chunkId: entry.chunkId, itemId: entry.itemId, score: dotProduct(query, entry.embedding) });
    }
    return hits;
  }
}
