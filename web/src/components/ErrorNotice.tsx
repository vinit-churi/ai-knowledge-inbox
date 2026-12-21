import { ApiError } from "../api/client";
import { Notice } from "./Notice";

// The one red state in the UI: something actually went wrong.
export function ErrorNotice({ error }: { error: Error }) {
  const requestId = error instanceof ApiError ? error.requestId : null;
  return (
    <div role="alert">
      <Notice tone="error">
        <p>{error.message}</p>
        {requestId && <p className="mt-1 text-xs text-red-700">Request ID: {requestId}</p>}
      </Notice>
    </div>
  );
}
