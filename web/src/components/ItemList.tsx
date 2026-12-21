import type { Item } from "../api/types";
import { ITEMS_LIMIT } from "../constants";
import type { ItemsStatus } from "../hooks/useItems";
import { Button } from "./Button";
import { ErrorNotice } from "./ErrorNotice";
import { ItemRow } from "./ItemRow";
import { Spinner } from "./Spinner";

interface ItemListProps {
  items: Item[];
  status: ItemsStatus;
  error: Error | null;
  hasMore: boolean;
  onRefresh: () => void;
}

export function ItemList({ items, status, error, hasMore, onRefresh }: ItemListProps) {
  return (
    <section aria-labelledby="items-heading" className="space-y-3">
      <h2 id="items-heading" className="text-lg font-semibold text-slate-900">
        Saved items
      </h2>
      <div aria-live="polite" className="space-y-3">
        {status === "loading" && (
          <p className="flex items-center gap-2 text-sm text-slate-600">
            <Spinner /> Loading your inbox…
          </p>
        )}

        {status === "error" && error && (
          <>
            <ErrorNotice error={error} />
            <Button variant="secondary" onClick={onRefresh}>
              Retry
            </Button>
          </>
        )}

        {status === "success" && items.length === 0 && (
          <p className="text-sm text-slate-600">Nothing saved yet. Add a note or a URL to get started.</p>
        )}

        {status === "success" && items.length > 0 && (
          <>
            <ul className="space-y-2">
              {items.map((item) => (
                <ItemRow key={item.id} item={item} onChanged={onRefresh} />
              ))}
            </ul>
            {hasMore && <p className="text-xs text-slate-500">Showing the newest {ITEMS_LIMIT} items.</p>}
          </>
        )}
      </div>
    </section>
  );
}
