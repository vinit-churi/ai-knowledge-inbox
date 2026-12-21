/**
 * Reciprocal rank fusion: merges several ranked lists into one.
 *
 * Each id scores the sum of 1 / (k + rank) over the lists it appears in (rank starts at 1).
 * Only positions are used, never raw scores, so a cosine similarity and a BM25 keyword score
 * do not need a common scale. k = 60 is the constant from the original paper (Cormack et al.,
 * 2009); it damps the gap between rank 1 and rank 2 so one list cannot dominate.
 */
export const RRF_K = 60;

export function fuseByReciprocalRank(rankedLists: number[][], k: number = RRF_K): number[] {
  const scores = new Map<number, number>();
  for (const list of rankedLists) {
    list.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1));
    });
  }
  // Map keeps insertion order and sort is stable, so ties keep the order of first appearance.
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

export interface Candidate {
  chunkId: number;
  itemId: string;
  text: string;
}

/**
 * Picks the final top-k from candidates that are already in rank order.
 * - at most `maxPerItem` chunks from one item, so a long article cannot crowd out other items;
 * - no two chunks with identical text (the same paragraph saved in two items).
 *
 * The per-item cap is a preference, not a hard limit: if slots are still free after every
 * item has had its share, they are filled with the best remaining chunks. A question about
 * one long article should not be answered from three chunks while three slots sit empty.
 */
export function selectDiverse<T extends Candidate>(ranked: T[], topK: number, maxPerItem: number): T[] {
  const unique = ranked.filter((candidate, index) => ranked.findIndex((other) => other.text === candidate.text) === index);

  const chosen = new Set<T>();
  const perItem = new Map<string, number>();
  for (const candidate of unique) {
    if (chosen.size === topK) break;
    const taken = perItem.get(candidate.itemId) ?? 0;
    if (taken >= maxPerItem) continue;
    perItem.set(candidate.itemId, taken + 1);
    chosen.add(candidate);
  }
  for (const candidate of unique) {
    if (chosen.size === topK) break;
    chosen.add(candidate); // a Set ignores the ones already chosen
  }
  return unique.filter((candidate) => chosen.has(candidate)); // back in rank order
}

// Words too common to say anything about what a question is looking for.
const STOPWORDS = new Set(
  ("a an and are as at be but by can did do does for from had has have how i if in is it its me my of on or " +
    "our so than that the their them then there these they this to was we were what when where which who why " +
    "will with would you your about any into").split(" "),
);
const MAX_KEYWORDS = 16;

/**
 * Turns free text into an FTS5 MATCH expression: the question's meaningful words, each
 * quoted, joined with OR. Quoting matters: FTS5 has its own query syntax (AND, NEAR, *, :, -),
 * and passing user text straight in would be a syntax error at best. Tokens contain only
 * letters and digits, so they can never contain a quote. Returns null if nothing is left.
 */
export function buildKeywordQuery(question: string): string | null {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const keywords = [...new Set(words)].filter((word) => word.length > 1 && !STOPWORDS.has(word));
  if (keywords.length === 0) return null;
  return keywords
    .slice(0, MAX_KEYWORDS)
    .map((word) => `"${word}"`)
    .join(" OR ");
}
