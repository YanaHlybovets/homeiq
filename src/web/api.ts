import type { ApiError, User } from "../shared/types.ts";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({ error: "server_error" }))) as ApiError;
    throw new ApiRequestError(res.status, body.error);
  }
  return (await res.json()) as T;
}

export const api = {
  me: () => request<User>("/me"),
};
