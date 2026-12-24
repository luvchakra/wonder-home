import { redact } from "../security/redact";
import { log } from "./logger";

/**
 * Provider-neutral error reporting (story 00-009).
 *
 * No monitoring vendor is wired in, and inventing one would be a fake
 * integration. This is the seam: every report lands in the structured log, and
 * on the live server the adapter set by `crash-alerts.ts` also emails the
 * platform's owner (2026-12-24).
 */

export type ErrorReport = {
  message: string;
  requestId?: string;
  /** Redacted before it leaves the process. */
  context?: Record<string, unknown>;
  /** Kept server-side only; never returned to a caller. */
  cause?: unknown;
};

export type ErrorReporter = (report: ErrorReport) => void;

/** On `globalThis`: Next builds `instrumentation.ts`, which sets it, and each route as separate module graphs. */
const REPORTER_KEY = Symbol.for("wonderhome.error-reporter");
const shared = globalThis as unknown as Record<symbol, ErrorReporter | null | undefined>;

export function setErrorReporter(next: ErrorReporter | null): void {
  shared[REPORTER_KEY] = next;
}

export function reportError(report: ErrorReport): void {
  const safe: ErrorReport = {
    message: report.message,
    requestId: report.requestId,
    context: redact(report.context ?? {}) as Record<string, unknown>,
  };

  log.error(safe.message, {
    requestId: safe.requestId,
    ...safe.context,
    errorName: report.cause instanceof Error ? report.cause.name : undefined,
  });

  shared[REPORTER_KEY]?.({ ...safe, cause: report.cause });
}
