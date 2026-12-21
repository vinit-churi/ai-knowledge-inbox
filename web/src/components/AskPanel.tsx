import { useState, type FormEvent } from "react";
import { ApiError, ask } from "../api/client";
import { QUESTION_MAX_CHARS } from "../constants";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { questionProblem } from "../lib/validation";
import { AnswerView } from "./AnswerView";
import { Button } from "./Button";
import { ErrorNotice } from "./ErrorNotice";
import { Field, INPUT_CLASS } from "./Field";
import { Spinner } from "./Spinner";

export function AskPanel() {
  const [question, setQuestion] = useState("");
  const query = useAsyncAction(ask);

  const isAsking = query.status === "loading";
  const problem = questionProblem(question);
  const serverMessage =
    query.status === "error" && query.error instanceof ApiError ? query.error.fieldMessage("question") : null;
  const questionError = serverMessage ?? (question ? problem : null);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (problem || isAsking) return;
    void query.run(question.trim());
  }

  return (
    <section aria-labelledby="ask-heading" className="space-y-4">
      <h2 id="ask-heading" className="text-lg font-semibold text-slate-900">
        Ask your inbox
      </h2>

      <form onSubmit={handleSubmit} className="space-y-2 rounded-lg border border-slate-200 bg-white p-4">
        <Field
          id="question"
          label="Question"
          error={questionError}
          hint={`${question.trim().length} / ${QUESTION_MAX_CHARS.toLocaleString()}`}
        >
          <input
            id="question"
            className={INPUT_CLASS}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="What do my notes say about…?"
          />
        </Field>
        <Button type="submit" disabled={problem !== null || isAsking}>
          {isAsking ? "Asking…" : "Ask"}
        </Button>
      </form>

      <div aria-live="polite" className="space-y-3">
        {query.status === "loading" && (
          <p className="flex items-center gap-2 text-sm text-slate-600">
            <Spinner /> Searching your inbox…
          </p>
        )}
        {query.status === "error" && <ErrorNotice error={query.error} />}
        {query.status === "success" && <AnswerView response={query.data} />}
      </div>
    </section>
  );
}
