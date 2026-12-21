import { NO_ANSWER_TOKEN } from "./prompt.js";

export interface CitationCheck {
  /** The answer with any marker that points at nothing removed. */
  answer: string;
  /** Markers that refer to a source that was actually sent, in order of first use. */
  cited: number[];
  /** Markers the model invented. Removed from the answer and logged. */
  invalid: number[];
}

// [3] and also [1, 2], which models sometimes write despite the instructions.
const MARKER_PATTERN = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

/**
 * A citation the model wrote is only a pointer. This guarantees the pointer is real: every
 * [n] left in the answer refers to a chunk that was in the prompt. It does NOT prove the chunk
 * supports the claim; the UI shows the stored snippet so the reader can check that.
 */
export function checkCitations(rawAnswer: string, sourceCount: number): CitationCheck {
  const cited: number[] = [];
  const invalid: number[] = [];

  const answer = rawAnswer.replace(MARKER_PATTERN, (_match, list: string) => {
    const kept: number[] = [];
    for (const marker of list.split(",").map((part) => Number(part.trim()))) {
      if (marker >= 1 && marker <= sourceCount) {
        kept.push(marker);
        if (!cited.includes(marker)) cited.push(marker);
      } else if (!invalid.includes(marker)) {
        invalid.push(marker);
      }
    }
    return kept.map((marker) => `[${marker}]`).join("");
  });

  // Removing a marker can leave "word ." behind; tidy the spacing it created.
  return { answer: answer.replace(/[ \t]+([.,;:!?])/g, "$1").replace(/[ \t]{2,}/g, " ").trim(), cited, invalid };
}

/** True when the model used the refusal token (tolerating quotes, a full stop or stray whitespace). */
export function isNoAnswer(rawAnswer: string): boolean {
  return rawAnswer.replace(/[^A-Za-z_]/g, "") === NO_ANSWER_TOKEN;
}
