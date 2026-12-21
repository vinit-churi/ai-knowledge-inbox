import type { Source } from "../api/types";
import { formatDate, formatScore } from "../lib/format";
import { ExternalLink } from "./ExternalLink";

interface SourceCardProps {
  source: Source;
  highlighted: boolean;
}

// The id lets a [n] marker in the answer scroll to this card.
export function sourceElementId(marker: number): string {
  return `source-${marker}`;
}

export function SourceCard({ source, highlighted }: SourceCardProps) {
  return (
    <li
      id={sourceElementId(source.marker)}
      className={`rounded-md border p-3 text-sm transition-colors ${
        highlighted ? "border-indigo-400 bg-indigo-50" : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-mono font-semibold text-indigo-700">[{source.marker}]</span>
        <span className="font-medium text-slate-900">{source.title}</span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs uppercase text-slate-600">{source.source_type}</span>
        <span className="text-xs text-slate-500">
          Saved {formatDate(source.saved_at)}
          {source.score !== null && ` · score ${formatScore(source.score)}`}
        </span>
      </div>
      <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-slate-300 pl-3 text-slate-700">
        {source.snippet}
      </blockquote>
      {source.source_type === "url" && source.source_url && (
        <p className="mt-2 break-all text-xs">
          <ExternalLink href={source.source_url}>{source.source_url}</ExternalLink>
        </p>
      )}
    </li>
  );
}
