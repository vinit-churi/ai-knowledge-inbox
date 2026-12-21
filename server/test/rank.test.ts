import { describe, expect, it } from "vitest";
import { buildKeywordQuery, fuseByReciprocalRank, selectDiverse } from "../src/retrieval/rank.js";
import { VectorIndex } from "../src/retrieval/vectorIndex.js";

describe("fuseByReciprocalRank", () => {
  it("ranks an id found by both lists above ids found by one", () => {
    // 2 scores 1/62 + 1/61; 1 scores 1/61; 3 scores 1/62.
    expect(fuseByReciprocalRank([[1, 2], [2, 3]])).toEqual([2, 1, 3]);
  });

  it("returns a single list unchanged and handles empty lists", () => {
    expect(fuseByReciprocalRank([[7, 8, 9], []])).toEqual([7, 8, 9]);
    expect(fuseByReciprocalRank([[], []])).toEqual([]);
  });
});

describe("selectDiverse", () => {
  const candidate = (chunkId: number, itemId: string, text = `text ${chunkId}`) => ({ chunkId, itemId, text });

  it("caps chunks per item so one long item cannot crowd out another", () => {
    const ranked = [candidate(1, "a"), candidate(2, "a"), candidate(3, "a"), candidate(4, "b")];
    expect(selectDiverse(ranked, 3, 2).map((c) => c.chunkId)).toEqual([1, 2, 4]);
  });

  it("fills leftover slots past the cap, in rank order, when no other item has candidates", () => {
    const ranked = [candidate(1, "a"), candidate(2, "a"), candidate(3, "a"), candidate(4, "b"), candidate(5, "a")];
    // Cap 2 picks 1, 2 and 4; two slots remain, so 3 and 5 are added back in their original order.
    expect(selectDiverse(ranked, 5, 2).map((c) => c.chunkId)).toEqual([1, 2, 3, 4, 5]);
    expect(selectDiverse(ranked, 4, 2).map((c) => c.chunkId)).toEqual([1, 2, 3, 4]);
  });

  it("drops chunks whose text is identical to one already selected", () => {
    const ranked = [candidate(1, "a", "same"), candidate(2, "b", "same"), candidate(3, "c", "other")];
    expect(selectDiverse(ranked, 3, 2).map((c) => c.chunkId)).toEqual([1, 3]);
  });

  it("stops at top-k", () => {
    const ranked = [candidate(1, "a"), candidate(2, "b"), candidate(3, "c")];
    expect(selectDiverse(ranked, 2, 2).map((c) => c.chunkId)).toEqual([1, 2]);
  });
});

describe("buildKeywordQuery", () => {
  it("keeps meaningful words, quoted and joined with OR", () => {
    expect(buildKeywordQuery("What is the wifi password?")).toBe('"wifi" OR "password"');
  });

  it("neutralises FTS5 syntax in user input", () => {
    expect(buildKeywordQuery('error "TS-999" AND NOT (foo*) title:bar')).toBe(
      '"error" OR "ts" OR "999" OR "not" OR "foo" OR "title" OR "bar"',
    );
  });

  it("returns null when only stopwords or punctuation remain", () => {
    expect(buildKeywordQuery("what is it?")).toBeNull();
    expect(buildKeywordQuery("?!")).toBeNull();
  });
});

describe("VectorIndex", () => {
  const vector = (...values: number[]) => Float32Array.from(values);
  const index = new VectorIndex();
  index.load([
    { chunkId: 1, itemId: "a", embedding: vector(1, 0) },
    { chunkId: 2, itemId: "b", embedding: vector(0, 1) },
    { chunkId: 3, itemId: "b", embedding: vector(0.6, 0.8) },
  ]);

  it("returns the most similar vectors first, by dot product", () => {
    const hits = index.search(vector(1, 0), 2);
    expect(hits.map((hit) => hit.chunkId)).toEqual([1, 3]);
    expect(hits[0]?.score).toBeCloseTo(1);
    expect(hits[1]?.score).toBeCloseTo(0.6);
  });

  it("returns nothing from an empty index", () => {
    expect(new VectorIndex().search(vector(1, 0), 5)).toEqual([]);
  });

  it("skips vectors of a different dimension instead of comparing them", () => {
    expect(index.search(vector(1, 0, 0), 5)).toEqual([]);
  });

  it("forgets an item's vectors when the item is removed", () => {
    const copy = new VectorIndex();
    copy.load([
      { chunkId: 1, itemId: "a", embedding: vector(1, 0) },
      { chunkId: 2, itemId: "b", embedding: vector(0, 1) },
    ]);
    copy.removeItem("a");
    expect(copy.search(vector(1, 0), 5).map((hit) => hit.chunkId)).toEqual([2]);
  });
});
