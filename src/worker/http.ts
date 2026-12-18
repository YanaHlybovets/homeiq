import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "./auth.ts";

/** An error the API answers with `{ error: code, ...extra }` and an HTTP status. */
export class HttpError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 429 | 503;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: 400 | 403 | 404 | 409 | 429 | 503, code: string, extra: Record<string, unknown> = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const notFound = () => new HttpError(404, "not_found");

/** Reads and validates the JSON body; throws a 400 with field-level issue codes. */
export async function body<S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, "validation_error", {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        code: i.code === "custom" ? i.message : i.code,
      })),
    });
  }
  return parsed.data;
}

/** A positive integer from the URL (":id"), or 404. */
export function idParam(c: Context<AppEnv>, name = "id"): number {
  const raw = c.req.param(name) ?? "";
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0) throw notFound();
  return n;
}

/** SQLite stores booleans as 0/1. */
export const bool = (v: unknown): boolean => v === 1 || v === true;
export const int = (b: boolean): 0 | 1 => (b ? 1 : 0);

/**
 * Builds "SET a = ?, b = ?" from the keys present in `patch` (only allowed
 * columns; names never come from the request), plus the values to bind.
 */
export function setClause(patch: Record<string, unknown>, columns: readonly string[]): { sql: string; values: unknown[] } {
  const keys = columns.filter((k) => k in patch && patch[k] !== undefined);
  return {
    sql: keys.map((k) => `${k} = ?`).join(", "),
    values: keys.map((k) => (typeof patch[k] === "boolean" ? int(patch[k] as boolean) : patch[k])),
  };
}
