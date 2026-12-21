import { useCallback, useEffect, useRef, useState } from "react";
import { listItems } from "../api/client";
import type { Item } from "../api/types";
import { ITEMS_LIMIT, POLL_INTERVAL_MS } from "../constants";
import { isAbortError, toError } from "../lib/errors";

export type ItemsStatus = "loading" | "success" | "error";

interface ItemsState {
  status: ItemsStatus;
  items: Item[];
  hasMore: boolean;
  error: Error | null;
}

const INITIAL_STATE: ItemsState = { status: "loading", items: [], hasMore: false, error: null };

export function useItems() {
  const [state, setState] = useState<ItemsState>(INITIAL_STATE);
  const controllerRef = useRef<AbortController | null>(null);
  const latestRequestId = useRef(0);

  const refresh = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++latestRequestId.current;

    // Show the spinner only when there is nothing on screen yet (first load or Retry after an error),
    // so background refreshes and polling never flash the list away.
    setState((current) =>
      current.status === "success" ? current : { ...current, status: "loading", error: null },
    );

    try {
      const response = await listItems(ITEMS_LIMIT, controller.signal);
      if (requestId !== latestRequestId.current) return; // a newer request has started
      setState({
        status: "success",
        items: response.items,
        hasMore: response.next_cursor !== null,
        error: null,
      });
    } catch (error) {
      if (isAbortError(error) || requestId !== latestRequestId.current) return;
      setState((current) => ({ ...current, status: "error", error: toError(error) }));
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      controllerRef.current?.abort();
      latestRequestId.current++;
    };
  }, [refresh]);

  // Poll only while something is still being processed. Each response replaces state.items,
  // which re-runs this effect and schedules the next poll, so polls never overlap.
  const hasPending = state.items.some((item) => item.status === "pending");
  useEffect(() => {
    if (!hasPending || state.status === "error") return;
    const timer = setTimeout(() => void refresh(), POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [hasPending, state.status, state.items, refresh]);

  return {
    items: state.items,
    status: state.status,
    error: state.error,
    hasMore: state.hasMore,
    refresh,
  };
}
