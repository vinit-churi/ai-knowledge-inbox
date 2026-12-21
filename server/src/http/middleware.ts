import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError, describeProviderFailure, ProviderError } from "../errors.js";
import { elapsedMs, type Logger } from "../logger.js";

declare module "express-serve-static-core" {
  interface Request {
    id: string;
    log: Logger;
  }
}

const SAFE_REQUEST_ID = /^[\w.-]{8,64}$/;

/**
 * Gives every request an id (the caller's X-Request-ID if it looks sane, otherwise a new one),
 * echoes it in the response header, and binds it to a logger so every log line of this request
 * carries it. An error shown in the UI can then be matched to its log lines.
 */
export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const supplied = req.get("x-request-id");
    req.id = supplied && SAFE_REQUEST_ID.test(supplied) ? supplied : randomUUID();
    req.log = logger.child({ request_id: req.id });
    res.setHeader("X-Request-ID", req.id);

    const startedAt = performance.now();
    res.on("finish", () => {
      // req.path has no query string; nothing user-typed beyond the route is logged.
      req.log.info({ event: "http_request", method: req.method, path: req.path, status: res.statusCode, duration_ms: elapsedMs(startedAt) });
    });
    next();
  };
}

/** POST bodies must be JSON; anything else gets a 415 instead of a confusing validation error. */
export const requireJsonBody: RequestHandler = (req, _res, next) => {
  if (req.method === "POST" && !req.is("application/json")) {
    next(new AppError(415, "unsupported_media_type", "Unsupported media type", "Send the request body as application/json."));
    return;
  }
  next();
};

export const routeNotFound: RequestHandler = (req, _res, next) => {
  next(new AppError(404, "route_not_found", "Not found", `No route for ${req.method} ${req.path}.`));
};

/**
 * The single place that turns any error into a response. Every error has the same body
 * (RFC 9457 "problem details") so the client needs one parser. Internal detail, such as
 * stack traces or provider messages, goes to the log, never to the response.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const problem = toAppError(error);
  if (problem.status >= 500) {
    req.log.error({ event: "request_failed", code: problem.code, status: problem.status, err: error });
  } else {
    req.log.info({ event: "request_rejected", code: problem.code, status: problem.status, detail: problem.detail });
  }
  res
    .status(problem.status)
    .type("application/problem+json")
    .json({
      type: "about:blank",
      title: problem.title,
      status: problem.status,
      detail: problem.detail,
      code: problem.code,
      ...(problem.fieldErrors ? { errors: problem.fieldErrors } : {}),
      request_id: req.id,
    });
};

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ProviderError) {
    // The server was acting as a gateway to the AI provider and got a bad response.
    return new AppError(502, "provider_unavailable", "AI provider unavailable", describeProviderFailure(error));
  }
  // Errors raised by express.json() carry a `type` describing what went wrong.
  const bodyParserType = (error as { type?: string } | null)?.type;
  if (bodyParserType === "entity.parse.failed") {
    return new AppError(400, "invalid_json", "Malformed JSON", "The request body is not valid JSON.");
  }
  if (bodyParserType === "entity.too.large") {
    return new AppError(413, "payload_too_large", "Payload too large", "The request body exceeds the size limit.");
  }
  return new AppError(500, "internal_error", "Internal server error", "Something went wrong on our side. Quote the request_id when reporting this.");
}
