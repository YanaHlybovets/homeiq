import { createMiddleware } from "hono/factory";
import type { User } from "../shared/types.ts";
import { defaultJwksFetcher, parseEmails, verifyAccessJwt, type JwksFetcher } from "./access.ts";
import { getOrCreateUser } from "./db.ts";

export type AppEnv = { Bindings: Cloudflare.Env; Variables: { user: User } };

/** Swappable in tests, so they never fetch real Access certificates. */
export const authDeps: { jwksFetcher: JwksFetcher } = { jwksFetcher: defaultJwksFetcher };

/**
 * Who is calling: a verified Cloudflare Access login, or, only when
 * ENVIRONMENT is "dev", the DEV_USER_EMAIL from the local vars file.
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
  if (env.ENVIRONMENT === "dev" && env.DEV_USER_EMAIL) return env.DEV_USER_EMAIL.trim().toLowerCase();
  if (!token) return { error: "unauthenticated", status: 401 };
  const email = await verifyAccessJwt(
    token,
    { teamDomain: env.ACCESS_TEAM_DOMAIN ?? "", aud: env.ACCESS_AUD ?? "", emails: parseEmails(env.ALLOWED_EMAILS) },
    undefined,
    authDeps.jwksFetcher,
  );
  return email ?? { error: "forbidden", status: 403 };
}
