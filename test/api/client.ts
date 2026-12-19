// Calls the API as a logged-in user (the dev bypass, only for tests).
import { env } from "cloudflare:workers";
import app from "../../src/worker/index.ts";

export const devEnv = { ...env, ENVIRONMENT: "dev", DEV_USER_EMAIL: "owner@example.com" };

export async function call<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await app.request(
    `/api${path}`,
    { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    devEnv,
  );
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

/** Same, but fails the test unless the status matches. */
export async function ok<T = any>(method: string, path: string, body?: unknown, status = method === "POST" ? 201 : 200): Promise<T> {
  const res = await call<T>(method, path, body);
  if (res.status !== status) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

export async function kindId(code: string): Promise<number> {
  const row = await env.DB.prepare("SELECT id FROM bill_kinds WHERE code = ?").bind(code).first<{ id: number }>();
  return row!.id;
}
