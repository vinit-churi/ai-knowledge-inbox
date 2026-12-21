/**
 * Recursive, structure-aware splitter.
 *
 * Goal: chunks of at most `maxChars` that break at the most natural boundary available.
 * It tries the coarsest boundary first (headings), and only falls back to a finer one
 * (paragraph, line, sentence, word) for a piece that is still too long. Adjacent small
 * pieces are packed back together up to the limit, so a short note is exactly one chunk.
 *
 * There is no overlap: chunks tile the text, so `content.slice(start, end)` is always the
 * chunk and offsets are exact. Boundary-aware splitting rarely cuts a thought in half, which
 * is the problem overlap exists to solve (see README, "Chunking").
 *
 * Sizes are in characters (UTF-16 code units, the same unit String.slice uses), not tokens:
 * no tokenizer dependency, and ~1,600 characters is roughly 400 English tokens.
 */
export interface ChunkOptions {
  maxChars: number;
  /** A fragment shorter than this is merged into the chunk before it when that fits. */
  minChars: number;
}

export interface ChunkSpan {
  start: number;
  end: number;
  text: string;
}

interface Range {
  start: number;
  end: number;
}

/** Coarsest first. Each pattern matches the separator; a cut is made right after it. */
const BOUNDARIES: RegExp[] = [
  /\n+(?=#{1,6} )/g, // before a Markdown heading, so a heading stays with the text under it
  /\n\s*\n/g, // blank line: paragraph
  /\n/g, // line
  /(?<=[.!?])\s+/g, // sentence end
  /\s+/g, // word
];

/** A merged chunk may exceed maxChars by this factor rather than leave a tiny orphan. */
const MERGE_SLACK = 1.25;

export function chunkText(content: string, options: ChunkOptions): ChunkSpan[] {
  const ranges = splitRange(content, { start: 0, end: content.length }, 0, options.maxChars)
    .map((range) => trimRange(content, range))
    .filter((range) => range.end > range.start);

  const merged = mergeSmallFragments(ranges, options);
  return merged.map((range) => ({ ...range, text: content.slice(range.start, range.end) }));
}

function splitRange(content: string, range: Range, level: number, maxChars: number): Range[] {
  if (range.end - range.start <= maxChars) return [range];

  const boundary = BOUNDARIES[level];
  if (!boundary) return cutAtFixedSize(content, range, maxChars);

  const pieces = cutAtBoundary(content, range, boundary);
  if (pieces.length === 1) return splitRange(content, range, level + 1, maxChars);

  const result: Range[] = [];
  let open: Range | null = null; // the chunk currently being packed
  for (const piece of pieces) {
    if (piece.end - piece.start > maxChars) {
      if (open) result.push(open);
      open = null;
      result.push(...splitRange(content, piece, level + 1, maxChars));
    } else if (open && piece.end - open.start <= maxChars) {
      open.end = piece.end;
    } else {
      if (open) result.push(open);
      open = { ...piece };
    }
  }
  if (open) result.push(open);
  return result;
}

/** Splits `range` after every match of `boundary`. The pieces are contiguous and cover the range. */
function cutAtBoundary(content: string, range: Range, boundary: RegExp): Range[] {
  const pattern = new RegExp(boundary.source, boundary.flags);
  pattern.lastIndex = range.start;
  const pieces: Range[] = [];
  let pieceStart = range.start;
  for (let match = pattern.exec(content); match && match.index < range.end; match = pattern.exec(content)) {
    const cut = Math.min(match.index + match[0].length, range.end);
    if (cut > pieceStart && cut < range.end) {
      pieces.push({ start: pieceStart, end: cut });
      pieceStart = cut;
    }
    if (match[0].length === 0) pattern.lastIndex += 1; // never loop on an empty match
  }
  pieces.push({ start: pieceStart, end: range.end });
  return pieces;
}

/** Last resort for text with no whitespace at all (a long URL, minified code). */
function cutAtFixedSize(content: string, range: Range, maxChars: number): Range[] {
  const pieces: Range[] = [];
  let start = range.start;
  while (start < range.end) {
    let end = Math.min(start + maxChars, range.end);
    if (end < range.end && isHighSurrogate(content.charCodeAt(end - 1))) end -= 1; // keep emoji whole
    pieces.push({ start, end });
    start = end;
  }
  return pieces;
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function trimRange(content: string, range: Range): Range {
  let { start, end } = range;
  while (start < end && /\s/.test(content.charAt(start))) start += 1;
  while (end > start && /\s/.test(content.charAt(end - 1))) end -= 1;
  return { start, end };
}

/**
 * A fragment under `minChars` (a lone title, a one-line closing remark) makes a poor search
 * target on its own, so it is joined to a neighbour: the chunk before it when that fits,
 * otherwise the chunk after it.
 */
function mergeSmallFragments(ranges: Range[], options: ChunkOptions): Range[] {
  const limit = options.maxChars * MERGE_SLACK;
  const isSmall = (range: Range) => range.end - range.start < options.minChars;

  const merged: Range[] = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && isSmall(range) && range.end - previous.start <= limit) {
      previous.end = range.end; // small fragment joins the chunk before it
    } else if (previous && isSmall(previous) && range.end - previous.start <= limit) {
      previous.end = range.end; // the chunk before was a small fragment with nothing to join: it leads this one
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}
