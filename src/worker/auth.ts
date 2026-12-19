import { createMiddleware } from "hono/factory";
import type { User } from "../shared/types.ts";
import { defaultJwksFetcher, parseEmails, verifyAccessJwt, type JwksFetcher } from "./access.ts";
import { getOrCreateUser } from "./db.ts";

export type AppEnv = { Bindings: Cloudflare.Env; Variables: { user: User } };

/** Swappable in tests, so they never fetch real Access certificates. */
export const authDeps: { jwksFetcher: JwksFetcher } = { jwksFetcher: defaultJwksFetcher };

/** The one shared account everyone uses when PUBLIC_MODE is "on". */
export const PUBLIC_USER_EMAIL = "family@homeiq.public";

/**
 * Who is calling:
 * - PUBLIC_MODE "on" (the owner's choice: the data is not sensitive and the
 *   app must open without a login): everyone is the shared family account;
 * - otherwise a verified Cloudflare Access login, or, only when ENVIRONMENT
 *   is "dev", the DEV_USER_EMAIL from the local vars file.
 * 401 = no login token; 403 = token invalid or email not allowed.
 */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const result = await callerEmail(c.env, c.req.header("Cf-Access-Jwt-Assertion"));
  if (typeof result !== "string") return c.json({ error: result.error }, result.status);
  c.set("user", await getOrCreateUser(c.env.DB, result));
  await next();
});

async function callerEmail(
  env: Cloudflare.Env,
  token: string | undefined,
): Promise<string | { error: string; status: 401 | 403 }> {
  if (env.PUBLIC_MODE === "on") return PUBLIC_USER_EMAIL;
  if (env.ENVIRONMENT === "dev" && env.DEV_USER_EMAIL) return env.DEV_USER_EMAIL.trim().toLowerCase();
  if (!token) return { error: "unauthenticated", status: 401 };
  const emails = parseEmails(env.ALLOWED_EMAILS);
  const result = await verifyAccessJwt(
    token,
    { teamDomain: (env.ACCESS_TEAM_DOMAIN ?? "").trim(), aud: (env.ACCESS_AUD ?? "").trim(), emails },
    undefined,
    authDeps.jwksFetcher,
  );
  if (result.ok) return result.email;
  // Logged for `wrangler tail` / Workers Logs. No email or token content.
  console.warn(JSON.stringify({ event: "access_rejected", reason: result.reason, allowlist_size: emails.length }));
  return { error: "forbidden", status: 403 };
}
