import type { ItemStatus } from "../api/types";
import { Spinner } from "./Spinner";

const BADGES: Record<ItemStatus, { label: string; classes: string }> = {
  pending: { label: "Indexing", classes: "bg-amber-100 text-amber-800" },
  ready: { label: "Ready", classes: "bg-green-100 text-green-800" },
  failed: { label: "Failed", classes: "bg-red-100 text-red-800" },
};

export function StatusBadge({ status }: { status: ItemStatus }) {
  const { label, classes } = BADGES[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${classes}`}>
      {status === "pending" && <Spinner />}
      {label}
    </span>
  );
}
