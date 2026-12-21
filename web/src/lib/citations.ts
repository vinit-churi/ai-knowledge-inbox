export type AnswerSegment =
  | { kind: "text"; text: string }
  | { kind: "marker"; marker: number };

const MARKER_PATTERN = /\[(\d+)\]/g;

// Splits answer text into plain text and [n] citation markers.
// A marker whose number is not in `knownMarkers` (the model invented it) stays plain text.
export function splitCitations(answer: string, knownMarkers: number[]): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  let pendingText = "";
  let lastIndex = 0;

  for (const match of answer.matchAll(MARKER_PATTERN)) {
    const marker = Number(match[1]);
    const matchStart = match.index;
    pendingText += answer.slice(lastIndex, matchStart);
    lastIndex = matchStart + match[0].length;

    if (knownMarkers.includes(marker)) {
      if (pendingText) segments.push({ kind: "text", text: pendingText });
      pendingText = "";
      segments.push({ kind: "marker", marker });
    } else {
      pendingText += match[0];
    }
  }

  pendingText += answer.slice(lastIndex);
  if (pendingText) segments.push({ kind: "text", text: pendingText });
  return segments;
}
