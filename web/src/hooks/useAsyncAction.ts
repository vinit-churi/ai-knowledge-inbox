import { useCallback, useEffect, useRef, useState } from "react";
import { toError } from "../lib/errors";

// One status value instead of several booleans, so the UI can never be "loading" and "failed" at once.
type AsyncState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; data: T }
  | { status: "error"; error: Error };

// `action` must be a stable function (module-level), otherwise `run` changes on every render.
export function useAsyncAction<Args extends unknown[], T>(action: (...args: Args) => Promise<T>) {
  const [state, setState] = useState<AsyncState<T>>({ status: "idle" });
  // Only the most recent run may update state, so a slow earlier call cannot overwrite a later one.
  const latestRunId = useRef(0);

  const run = useCallback(
    async (...args: Args): Promise<T | undefined> => {
      const runId = ++latestRunId.current;
      setState({ status: "loading" }); // drops any previous data immediately
      try {
        const data = await action(...args);
        if (runId !== latestRunId.current) return undefined;
        setState({ status: "success", data });
        return data;
      } catch (error) {
        if (runId === latestRunId.current) setState({ status: "error", error: toError(error) });
        return undefined;
      }
    },
    [action],
  );

  // Invalidates any in-flight run as well as clearing the state.
  const reset = useCallback(() => {
    latestRunId.current++;
    setState({ status: "idle" });
  }, []);

  // Ignore results that arrive after unmount.
  useEffect(
    () => () => {
      latestRunId.current++;
    },
    [],
  );

  return { ...state, run, reset };
}
