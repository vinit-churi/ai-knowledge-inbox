import { deleteItem, ingest } from "../api/client";
import type { Item } from "../api/types";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { formatDate } from "../lib/format";
import { Button } from "./Button";
import { ErrorNotice } from "./ErrorNotice";
import { ExternalLink } from "./ExternalLink";
import { StatusBadge } from "./StatusBadge";

interface ItemRowProps {
  item: Item;
  onChanged: () => void;
}

export function ItemRow({ item, onChanged }: ItemRowProps) {
  const removal = useAsyncAction(deleteItem);
  const retry = useAsyncAction(ingest);
  const isBusy = removal.status === "loading" || retry.status === "loading";

  // Notes cannot be retried from the list because it does not contain their full text.
  const canRetry = item.status === "failed" && item.type === "url" && item.source_url !== null;

  async function handleDelete() {
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    await removal.run(item.id);
    onChanged();
  }

  async function handleRetry() {
    if (item.source_url === null) return;
    await retry.run({ type: "url", url: item.source_url });
    onChanged();
  }

  const actionError = removal.status === "error" ? removal.error : retry.status === "error" ? retry.error : null;

  return (
    <li className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium text-slate-900">{item.title}</h3>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs uppercase text-slate-600">{item.type}</span>
        <StatusBadge status={item.status} />
        {item.truncated && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">truncated</span>
        )}
      </div>

      <p className="text-xs text-slate-500">
        Saved {formatDate(item.created_at)}
        {item.status === "ready" && ` · ${item.chunk_count} ${item.chunk_count === 1 ? "chunk" : "chunks"}`}
      </p>

      {item.preview && <p className="line-clamp-2 text-sm text-slate-700">{item.preview}</p>}

      {item.type === "url" && item.source_url && (
        <p className="break-all text-sm">
          <ExternalLink href={item.source_url}>{item.source_url}</ExternalLink>
        </p>
      )}

      {item.status === "failed" && item.error && (
        <p className="text-sm text-red-700">Could not index this item: {item.error.message}</p>
      )}

      {actionError && <ErrorNotice error={actionError} />}

      <div className="flex gap-2">
        {canRetry && (
          <Button variant="secondary" onClick={handleRetry} disabled={isBusy}>
            Retry
          </Button>
        )}
        <Button variant="danger" onClick={handleDelete} disabled={isBusy}>
          Delete
        </Button>
      </div>
    </li>
  );
}
