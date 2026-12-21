import type { Source } from "../api/types";
import { SourceCard } from "./SourceCard";

interface SourceListProps {
  heading: string;
  sources: Source[];
  highlightedMarker: number | null;
}

export function SourceList({ heading, sources, highlightedMarker }: SourceListProps) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-slate-900">{heading}</h3>
      <ul className="space-y-2">
        {sources.map((source) => (
          <SourceCard key={source.marker} source={source} highlighted={source.marker === highlightedMarker} />
        ))}
      </ul>
    </section>
  );
}
