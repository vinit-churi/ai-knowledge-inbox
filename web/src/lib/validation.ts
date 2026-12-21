import { NOTE_MAX_CHARS, QUESTION_MAX_CHARS, TITLE_MAX_CHARS, URL_MAX_CHARS } from "../constants";

// Each function returns a message when the input is invalid, or null when it is fine.

export function contentProblem(content: string): string | null {
  const length = content.trim().length;
  if (length === 0) return "Write something to save.";
  if (length > NOTE_MAX_CHARS) return `Notes can be at most ${NOTE_MAX_CHARS.toLocaleString()} characters.`;
  return null;
}

export function titleProblem(title: string): string | null {
  if (title.trim().length > TITLE_MAX_CHARS) return `Titles can be at most ${TITLE_MAX_CHARS} characters.`;
  return null;
}

export function urlProblem(url: string): string | null {
  const trimmed = url.trim();
  if (trimmed.length === 0) return "Enter a URL.";
  if (trimmed.length > URL_MAX_CHARS) return `URLs can be at most ${URL_MAX_CHARS.toLocaleString()} characters.`;
  try {
    const { protocol } = new URL(trimmed);
    if (protocol !== "http:" && protocol !== "https:") return "The URL must start with http:// or https://.";
  } catch {
    return "That does not look like a valid URL.";
  }
  return null;
}

export function questionProblem(question: string): string | null {
  const length = question.trim().length;
  if (length === 0) return "Type a question.";
  if (length > QUESTION_MAX_CHARS) return `Questions can be at most ${QUESTION_MAX_CHARS.toLocaleString()} characters.`;
  return null;
}
