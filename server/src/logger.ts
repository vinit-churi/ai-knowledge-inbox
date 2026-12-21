import { pino, type Logger } from "pino";

export type { Logger };

/**
 * One JSON object per line on stdout. Every line carries an `event` name plus ids, counts and
 * timings; never note bodies, prompts, API keys or full URLs.
 */
export function createLogger(level: string): Logger {
  return pino({
    level,
    base: { service: "knowledge-inbox" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: ["req.headers.authorization", "*.apiKey"],
  });
}

/** Wall-clock milliseconds since `startedAt` (from performance.now()), rounded for logs. */
export function elapsedMs(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}
