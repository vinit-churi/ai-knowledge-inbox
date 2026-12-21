import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, ask, deleteItem, listItems } from "./client";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function catchError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

describe("api client", () => {
  it("returns parsed JSON on success", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], next_cursor: null }, 200));

    await expect(listItems(100)).resolves.toEqual({ items: [], next_cursor: null });
    expect(fetchMock).toHaveBeenCalledWith("/api/items?limit=100", expect.objectContaining({ method: "GET" }));
  });

  it("sends the question as a JSON body", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "no_answer" }, 200));

    await ask("What is RAG?");

    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"question":"What is RAG?"}');
  });

  it("turns a 422 problem response into an ApiError with field errors", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          type: "about:blank",
          title: "Validation failed",
          status: 422,
          detail: "The request body is invalid.",
          code: "validation_error",
          errors: [{ path: "content", message: "Must not be empty" }],
          request_id: "req_123",
        },
        422,
      ),
    );

    const error = await catchError(ask("x"));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: "validation_error",
      title: "Validation failed",
      detail: "The request body is invalid.",
      fieldErrors: [{ path: "content", message: "Must not be empty" }],
      requestId: "req_123",
    });
  });

  it("gives a generic ApiError when a 500 is not JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>Bad gateway</html>", { status: 500 }));

    const error = await catchError(listItems(100));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 500,
      code: "http_error",
      detail: "The server returned an unexpected response (500).",
      fieldErrors: [],
      requestId: null,
    });
  });

  it("reports a rejected fetch as network_error", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const error = await catchError(listItems(100));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: "network_error", status: 0 });
  });

  it("resolves a 204 without reading a body", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(deleteItem("abc")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("/api/items/abc", expect.objectContaining({ method: "DELETE" }));
  });
});
