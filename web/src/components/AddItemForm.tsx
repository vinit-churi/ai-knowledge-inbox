import { useState, type ChangeEvent, type FormEvent } from "react";
import { ApiError, ingest } from "../api/client";
import type { IngestRequest } from "../api/types";
import { NOTE_MAX_CHARS } from "../constants";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { contentProblem, titleProblem, urlProblem } from "../lib/validation";
import { Button } from "./Button";
import { ErrorNotice } from "./ErrorNotice";
import { Field, INPUT_CLASS } from "./Field";

type Mode = "note" | "url";

const FIELDS_BY_MODE: Record<Mode, string[]> = {
  note: ["title", "content"],
  url: ["url"],
};

export function AddItemForm({ onSaved }: { onSaved: () => void }) {
  const [mode, setMode] = useState<Mode>("note");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [url, setUrl] = useState("");
  const submission = useAsyncAction(ingest);

  const isSubmitting = submission.status === "loading";
  const titleError = titleProblem(title);
  const contentError = contentProblem(content);
  const urlError = urlProblem(url);
  const isValid = mode === "note" ? !titleError && !contentError : !urlError;

  // Server errors (after a submit) win over local hints; local hints only show once the user has typed.
  const serverError = submission.status === "error" && submission.error instanceof ApiError ? submission.error : null;
  const showServerDetail =
    submission.status === "error" &&
    (!serverError || serverError.fieldErrors.length === 0 || serverError.hasFieldErrorsOutside(FIELDS_BY_MODE[mode]));

  function buildRequest(): IngestRequest {
    if (mode === "url") return { type: "url", url: url.trim() };
    const trimmedTitle = title.trim();
    return { type: "note", content: content.trim(), ...(trimmedTitle && { title: trimmedTitle }) };
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!isValid || isSubmitting) return;
    const result = await submission.run(buildRequest());
    if (!result) return;
    setTitle("");
    setContent("");
    setUrl("");
    onSaved();
  }

  // Editing a field clears the previous result so an old confirmation or server error is never shown next to new text.
  function editing(setValue: (value: string) => void) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setValue(event.target.value);
      submission.reset();
    };
  }

  function switchMode(next: Mode) {
    setMode(next);
    submission.reset();
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      {/* Disabled while saving so edits cannot race with the request. */}
      <fieldset disabled={isSubmitting} className="space-y-3">
        <legend className="sr-only">Add to your inbox</legend>

        <div role="group" aria-label="What to save" className="flex gap-2">
          {(["note", "url"] as const).map((option) => (
            <Button
              key={option}
              variant={mode === option ? "primary" : "secondary"}
              aria-pressed={mode === option}
              onClick={() => switchMode(option)}
            >
              {option === "note" ? "Note" : "URL"}
            </Button>
          ))}
        </div>

        {mode === "note" ? (
          <>
            <Field id="note-title" label="Title (optional)" error={serverError?.fieldMessage("title") ?? (title ? titleError : null)}>
              <input
                id="note-title"
                className={INPUT_CLASS}
                value={title}
                onChange={editing(setTitle)}
                placeholder="Defaults to the start of the note"
              />
            </Field>
            <Field
              id="note-content"
              label="Note"
              error={serverError?.fieldMessage("content") ?? (content ? contentError : null)}
              hint={`${content.trim().length.toLocaleString()} / ${NOTE_MAX_CHARS.toLocaleString()}`}
            >
              <textarea
                id="note-content"
                className={INPUT_CLASS}
                rows={6}
                value={content}
                onChange={editing(setContent)}
              />
            </Field>
          </>
        ) : (
          <Field id="url-input" label="Web page URL" error={serverError?.fieldMessage("url") ?? (url ? urlError : null)}>
            <input
              id="url-input"
              type="url"
              className={INPUT_CLASS}
              value={url}
              onChange={editing(setUrl)}
              placeholder="https://example.com/article"
            />
          </Field>
        )}

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!isValid || isSubmitting}>
            {isSubmitting ? "Saving…" : "Save to inbox"}
          </Button>
          <p aria-live="polite" className="text-sm text-slate-600">
            {submission.status === "success" && (submission.data.duplicate ? "Already in your inbox" : "Saved — indexing…")}
          </p>
        </div>
      </fieldset>

      <div aria-live="polite">
        {submission.status === "error" && showServerDetail && <ErrorNotice error={submission.error} />}
      </div>
    </form>
  );
}
