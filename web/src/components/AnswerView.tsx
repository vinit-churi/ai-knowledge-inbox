import { useEffect, useState } from "react";
import type { QueryResponse, QueryWarning } from "../api/types";
import { HIGHLIGHT_MS } from "../constants";
import { AnswerText } from "./AnswerText";
import { Notice } from "./Notice";
import { SourceList } from "./SourceList";
import { sourceElementId } from "./SourceCard";

const WARNING_TEXT: Record<QueryWarning, string> = {
  uncited: "This answer cites no saved source — treat it as unverified.",
  truncated: "The answer was cut off.",
};

export function AnswerView({ response }: { response: QueryResponse }) {
  const [highlightedMarker, setHighlightedMarker] = useState<number | null>(null);

  useEffect(() => {
    if (highlightedMarker === null) return;
    const timer = setTimeout(() => setHighlightedMarker(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightedMarker]);

  function goToSource(marker: number) {
    document.getElementById(sourceElementId(marker))?.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMarker(marker);
  }

  const { status, answer, message, warnings, sources, meta } = response;
  const citedSources = sources.filter((source) => source.cited);
  const otherSources = sources.filter((source) => !source.cited);

  return (
    <div className="space-y-4">
      {status === "answered" && answer !== null && (
        <>
          <section aria-labelledby="answer-heading" className="space-y-3">
            <h3 id="answer-heading" className="text-sm font-semibold text-slate-900">
              Answer
            </h3>
            {warnings.map((warning) => (
              <Notice key={warning} tone="warning">
                {WARNING_TEXT[warning]}
              </Notice>
            ))}
            <AnswerText answer={answer} sources={sources} onMarkerClick={goToSource} />
          </section>
          {citedSources.length > 0 && (
            <SourceList heading="Sources cited" sources={citedSources} highlightedMarker={highlightedMarker} />
          )}
          {otherSources.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-slate-700">Also retrieved ({otherSources.length})</summary>
              <div className="mt-2">
                <SourceList heading="Retrieved but not cited" sources={otherSources} highlightedMarker={highlightedMarker} />
              </div>
            </details>
          )}
        </>
      )}

      {status === "no_answer" && (
        <>
          <Notice tone="neutral" heading="No answer found">
            {message}
          </Notice>
          {sources.length > 0 && (
            <SourceList heading="Closest matches in your inbox" sources={sources} highlightedMarker={highlightedMarker} />
          )}
        </>
      )}

      {status === "sources_only" && (
        <>
          <Notice tone="warning" heading="Sources only">
            {message}
          </Notice>
          <SourceList heading="Relevant passages" sources={sources} highlightedMarker={highlightedMarker} />
        </>
      )}

      <p className="text-xs text-slate-500">
        {meta.chat_model} · {meta.embedding_model} · {meta.retrieval_mode === "hybrid" ? "hybrid retrieval" : "keyword-only retrieval"} · {meta.latency_ms} ms
      </p>
    </div>
  );
}
