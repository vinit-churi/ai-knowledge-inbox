import type { Source } from "../api/types";
import { splitCitations } from "../lib/citations";

interface AnswerTextProps {
  answer: string;
  sources: Source[];
  onMarkerClick: (marker: number) => void;
}

export function AnswerText({ answer, sources, onMarkerClick }: AnswerTextProps) {
  const knownMarkers = sources.map((source) => source.marker);
  const segments = splitCitations(answer, knownMarkers);

  return (
    <p className="whitespace-pre-wrap leading-relaxed text-slate-900">
      {segments.map((segment, index) =>
        segment.kind === "text" ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <button
            key={index}
            type="button"
            aria-label={`Go to source ${segment.marker}`}
            onClick={() => onMarkerClick(segment.marker)}
            className="mr-px rounded bg-indigo-100 px-1 align-baseline font-mono text-xs font-semibold text-indigo-800 hover:bg-indigo-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            [{segment.marker}]
          </button>
        ),
      )}
    </p>
  );
}
