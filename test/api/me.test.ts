import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearJwksCache, defaultJwksFetcher } from "../../src/worker/access.ts";
import { authDeps } from "../../src/worker/auth.ts";
import app from "../../src/worker/index.ts";
import { makeSigner } from "../helpers.ts";

const get = (headers: Record<string, string> = {}, e: Cloudflare.Env = env) =>
  app.request("/api/me", { headers }, e);

describe("GET /api/me", () => {
  let signer: Awaited<ReturnType<typeof makeSigner>>;
  beforeEach(async () => {
    clearJwksCache();
    signer = await makeSigner();
    authDeps.jwksFetcher = signer.fetcher;
  });
  afterEach(() => {
    authDeps.jwksFetcher = defaultJwksFetcher;
  });

  it("returns 401 without an Access token", async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
  });

  it("returns 403 for an invalid token", async () => {
    const res = await get({ "Cf-Access-Jwt-Assertion": "a.b.c" });
    expect(res.status).toBe(403);
  });

  it("returns 403 for a valid token whose email is not allowed", async () => {
    const token = await signer.sign({ email: "stranger@example.com" });
    expect((await get({ "Cf-Access-Jwt-Assertion": token })).status).toBe(403);
  });

  it("creates the user on first login and returns the same row afterwards", async () => {
    const token = await signer.sign({ email: "mom@example.com" });
    const first = await get({ "Cf-Access-Jwt-Assertion": token });
    expect(first.status).toBe(200);
    const user = await first.json();
    expect(user).toMatchObject({ email: "mom@example.com", display_name: "mom", locale: "uk", font_scale: 100 });

    const again = await (await get({ "Cf-Access-Jwt-Assertion": token })).json();
    expect(again).toEqual(user);
    const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())!;
    expect(n).toBe(1);
  });

  it("uses DEV_USER_EMAIL only when ENVIRONMENT is dev", async () => {
    const dev = await get({}, { ...env, ENVIRONMENT: "dev", DEV_USER_EMAIL: "Dev@Example.com" });
    expect(dev.status).toBe(200);
    expect(await dev.json()).toMatchObject({ email: "dev@example.com" });

    const prod = await get({}, { ...env, ENVIRONMENT: "prod", DEV_USER_EMAIL: "dev@example.com" });
    expect(prod.status).toBe(401);
  });

  it("lets everyone in as the shared family account when PUBLIC_MODE is on", async () => {
    const open = await get({}, { ...env, PUBLIC_MODE: "on" });
    expect(open.status).toBe(200);
    expect(await open.json()).toMatchObject({ email: "family@homeiq.public" });

    const closed = await get({}, { ...env, PUBLIC_MODE: "off" });
    expect(closed.status).toBe(401);
  });

  it("answers unknown API paths with JSON 404", async () => {
    const res = await app.request("/api/nope", { headers: { "Cf-Access-Jwt-Assertion": await signer.sign({ email: "owner@example.com" }) } }, env);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });
});
