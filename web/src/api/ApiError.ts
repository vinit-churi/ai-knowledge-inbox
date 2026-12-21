export interface FieldError {
  path: string;
  message: string;
}

interface ApiErrorInit {
  status: number;
  code: string;
  title: string;
  detail: string;
  fieldErrors?: FieldError[];
  requestId?: string | null;
}

// Every failed request ends up as one of these: server problem responses (RFC 9457),
// responses that are not JSON, and network failures.
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly fieldErrors: FieldError[];
  readonly requestId: string | null;

  constructor(init: ApiErrorInit) {
    super(init.detail);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail;
    this.fieldErrors = init.fieldErrors ?? [];
    this.requestId = init.requestId ?? null;
  }

  static network(): ApiError {
    return new ApiError({
      status: 0,
      code: "network_error",
      title: "Network error",
      detail: "Could not reach the server. Check your connection and try again.",
    });
  }

  // `body` is whatever JSON the server sent (or null if it was not JSON).
  static fromResponse(status: number, body: unknown): ApiError {
    if (!isRecord(body) || typeof body.detail !== "string") {
      return new ApiError({
        status,
        code: "http_error",
        title: "Request failed",
        detail: `The server returned an unexpected response (${status}).`,
      });
    }
    return new ApiError({
      status,
      code: typeof body.code === "string" ? body.code : "http_error",
      title: typeof body.title === "string" ? body.title : "Request failed",
      detail: body.detail,
      fieldErrors: readFieldErrors(body.errors),
      requestId: typeof body.request_id === "string" ? body.request_id : null,
    });
  }

  // The server may report a path like "content" or "body.content"; only the last part names the field.
  fieldMessage(field: string): string | null {
    const match = this.fieldErrors.find((error) => lastPathPart(error.path) === field);
    return match?.message ?? null;
  }

  // True when some field error points at a field the form does not show.
  hasFieldErrorsOutside(fields: string[]): boolean {
    return this.fieldErrors.some((error) => !fields.includes(lastPathPart(error.path)));
  }
}

function lastPathPart(path: string): string {
  return path.split(/[./]/).pop() ?? path;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readFieldErrors(errors: unknown): FieldError[] {
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((entry) =>
    isRecord(entry) && typeof entry.path === "string" && typeof entry.message === "string"
      ? [{ path: entry.path, message: entry.message }]
      : [],
  );
}
