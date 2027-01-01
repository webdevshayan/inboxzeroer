import { z } from "zod";

// Machine codes per contracts/api.md error envelope.
export type ApiErrorCode =
  | "AUTH_REQUIRED"
  | "AUTH_INVALID"
  | "RATE_LIMITED"
  | "VALIDATION_FAILED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IMAP_UNREACHABLE"
  | "LLM_ERROR"
  | "INTERNAL";

const STATUS: Record<ApiErrorCode, number> = {
  AUTH_REQUIRED: 401,
  AUTH_INVALID: 401,
  RATE_LIMITED: 429,
  VALIDATION_FAILED: 422,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IMAP_UNREACHABLE: 502,
  LLM_ERROR: 502,
  INTERNAL: 500,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly retryAfterSec?: number;
  constructor(code: ApiErrorCode, message: string, retryAfterSec?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...(headers ?? {}) },
  });
}

function envelope(error: string, code: ApiErrorCode): { error: string; code: ApiErrorCode } {
  return { error, code };
}

export function errorResponse(err: ApiError): Response {
  const headers: Record<string, string> = {};
  if (err.retryAfterSec !== undefined) headers["retry-after"] = String(err.retryAfterSec);
  return json(envelope(err.message, err.code), STATUS[err.code], headers);
}

/** Wrap a route handler: ApiError -> envelope; zod -> 422; unknown -> 500, logged. */
export function handle(fn: () => Promise<Response>): Promise<Response> {
  return fn().catch((err) => {
    if (err instanceof ApiError) return errorResponse(err);
    if (err instanceof z.ZodError) {
      const first = err.issues[0]?.message ?? "invalid request";
      return json(envelope(first, "VALIDATION_FAILED"), 422);
    }
    // Metadata only: kind code, no message, no stack, no payload (nolog gate —
    // "no secret value ever appears in a log line", contracts/api.md).
    console.error(
      JSON.stringify({ event: "unhandled_error", kind: (err as Error)?.name ?? "Unknown" }),
    );
    return json(envelope("unexpected server error", "INTERNAL"), 500);
  });
}
