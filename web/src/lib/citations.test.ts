import { describe, expect, it } from "vitest";
import { splitCitations } from "./citations";

describe("splitCitations", () => {
  it("returns one text segment when there are no markers", () => {
    expect(splitCitations("Just text.", [1, 2])).toEqual([{ kind: "text", text: "Just text." }]);
  });

  it("splits out a single marker", () => {
    expect(splitCitations("Cats sleep a lot [1].", [1])).toEqual([
      { kind: "text", text: "Cats sleep a lot " },
      { kind: "marker", marker: 1 },
      { kind: "text", text: "." },
    ]);
  });

  it("splits adjacent markers without empty text between them", () => {
    expect(splitCitations("Both agree [1][2]", [1, 2])).toEqual([
      { kind: "text", text: "Both agree " },
      { kind: "marker", marker: 1 },
      { kind: "marker", marker: 2 },
    ]);
  });

  it("keeps a marker that matches no source as plain text", () => {
    expect(splitCitations("See [1] and [7].", [1])).toEqual([
      { kind: "text", text: "See " },
      { kind: "marker", marker: 1 },
      { kind: "text", text: " and [7]." },
    ]);
  });

  it("leaves other brackets alone", () => {
    expect(splitCitations("A [note] about [x] things", [1])).toEqual([
      { kind: "text", text: "A [note] about [x] things" },
    ]);
  });
});
