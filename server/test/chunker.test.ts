import { describe, expect, it } from "vitest";
import { chunkText } from "../src/ingestion/chunker.js";

const options = { maxChars: 100, minChars: 20 };

describe("chunkText", () => {
  it("returns nothing for empty or whitespace-only text", () => {
    expect(chunkText("", options)).toEqual([]);
    expect(chunkText("  \n\n \t ", options)).toEqual([]);
  });

  it("keeps a short note as exactly one chunk", () => {
    const note = "Buy oat milk on Friday.";
    expect(chunkText(note, options)).toEqual([{ start: 0, end: 23, text: note }]);
  });

  it("packs small paragraphs together and breaks between paragraphs, not inside them", () => {
    const a = "A".repeat(40);
    const b = "B".repeat(40);
    const c = "C".repeat(40);
    const chunks = chunkText(`${a}\n\n${b}\n\n${c}`, options);
    // a + blank line + b is 82 characters and fits; adding c (124) would not.
    expect(chunks.map((chunk) => chunk.text)).toEqual([`${a}\n\n${b}`, c]);
    expect(chunks[1]).toMatchObject({ start: 84, end: 124 });
  });

  it("falls back to sentence boundaries for a paragraph that is too long", () => {
    const first = "The first sentence is about sixty characters long, more or less.";
    const second = "The second sentence is also about sixty characters long, yes.";
    const chunks = chunkText(`${first} ${second}`, options);
    expect(chunks.map((chunk) => chunk.text)).toEqual([first, second]);
  });

  it("starts a new chunk at a heading so the heading stays with its section", () => {
    const intro = "Intro paragraph that is long enough to stand alone as text here.";
    const section = "## Setup\n\nInstall the dependencies and copy the example environment file.";
    const chunks = chunkText(`${intro}\n\n${section}`, options);
    expect(chunks.map((chunk) => chunk.text)).toEqual([intro, section]);
  });

  it("never exceeds the limit and loses no characters, even with no whitespace at all", () => {
    const text = "x".repeat(250);
    const chunks = chunkText(text, { maxChars: 100, minChars: 0 });
    expect(chunks.map((chunk) => chunk.text.length)).toEqual([100, 100, 50]);
    expect(chunks.map((chunk) => chunk.text).join("")).toBe(text);
  });

  it("merges a tiny trailing fragment into the previous chunk instead of leaving an orphan", () => {
    const long = "L".repeat(95);
    const chunks = chunkText(`${long}\n\nThe end.`, options);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toBe(`${long}\n\nThe end.`);
  });

  it("joins a tiny leading fragment, such as a lone title, to the chunk after it", () => {
    const body = "B".repeat(95);
    const chunks = chunkText(`Page title\n\n${body}\n\n${"C".repeat(95)}`, options);
    expect(chunks.map((chunk) => chunk.text)).toEqual([`Page title\n\n${body}`, "C".repeat(95)]);
  });

  it("produces offsets that slice the original text exactly, in order, without overlap", () => {
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} has a few words in it. And a second sentence.`).join("\n\n");
    const chunks = chunkText(text, options);
    expect(chunks.length).toBeGreaterThan(5);
    let previousEnd = 0;
    for (const chunk of chunks) {
      expect(text.slice(chunk.start, chunk.end)).toBe(chunk.text);
      expect(chunk.start).toBeGreaterThanOrEqual(previousEnd);
      expect(chunk.text.length).toBeLessThanOrEqual(options.maxChars * 1.25);
      // Only whitespace may sit between consecutive chunks.
      expect(text.slice(previousEnd, chunk.start).trim()).toBe("");
      previousEnd = chunk.end;
    }
    expect(text.slice(previousEnd).trim()).toBe("");
  });

  it("does not split an emoji when cutting at a fixed size", () => {
    const text = "a".repeat(99) + "😀" + "b".repeat(50);
    const chunks = chunkText(text, { maxChars: 100, minChars: 0 });
    expect(chunks[0]?.text).toBe("a".repeat(99));
    expect(chunks[1]?.text.startsWith("😀")).toBe(true);
  });
});
