// Verifies the Cloudflare Access login token (Cf-Access-Jwt-Assertion).
// Access already blocks visitors at the edge; this check means the Worker
// trusts nothing it hasn't verified itself: signature (team certs), issuer,
// audience tag, expiry, and the email allowlist.

export interface AccessConfig {
  /** e.g. "yourteam.cloudflareaccess.com" */
  teamDomain: string;
  /** The Access application's Audience (AUD) tag. */
  aud: string;
  /** Allowed emails, lowercase. */
  emails: string[];
}

interface Jwk extends JsonWebKey {
  kid: string;
}
export type JwksFetcher = (url: string) => Promise<{ keys: Jwk[] }>;

export const defaultJwksFetcher: JwksFetcher = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`certs: HTTP ${res.status}`);
  return (await res.json()) as { keys: Jwk[] };
};

let cache: { url: string; at: number; keys: Jwk[] } | null = null;
const CACHE_S = 3600;

/** Test hook: forget cached keys. */
export function clearJwksCache(): void {
  cache = null;
}

function b64urlBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const b64urlJson = (s: string): Record<string, unknown> => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function keysFor(url: string, now: number, fetcher: JwksFetcher, refresh: boolean): Promise<Jwk[]> {
  if (!refresh && cache?.url === url && now - cache.at < CACHE_S) return cache.keys;
  const { keys } = await fetcher(url);
  cache = { url, at: now, keys };
  return keys;
}

/** Parses the ALLOWED_EMAILS secret ("a@x.com, b@y.com") into lowercase emails; also tolerates quotes or <> typed around them. */
export function parseEmails(list: string | undefined): string[] {
  return (list ?? "")
    .split(",")
    .map((e) => e.trim().replace(/^["'<]+|["'>]+$/g, "").trim().toLowerCase())
    .filter(Boolean);
}

/** Why a token was rejected. Safe to log: contains no email or token data. */
export type RejectReason =
  | "not_configured"
  | "malformed"
  | "bad_header"
  | "unknown_key"
  | "certs_error"
  | "bad_signature"
  | "wrong_issuer"
  | "wrong_audience"
  | "expired"
  | "not_yet_valid"
  | "email_not_allowed";

export type VerifyResult = { ok: true; email: string } | { ok: false; reason: RejectReason };

/** Verifies the token and returns the allowlisted email (lowercase), or why it was rejected. Never throws. */
export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  now = Math.floor(Date.now() / 1000),
  fetcher: JwksFetcher = defaultJwksFetcher,
): Promise<VerifyResult> {
  const reject = (reason: RejectReason): VerifyResult => ({ ok: false, reason });
  if (!config.teamDomain || !config.aud || config.emails.length === 0) return reject("not_configured");

  let h: string, p: string, s: string, header: Record<string, unknown>, payload: Record<string, unknown>;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return reject("malformed");
    [h = "", p = "", s = ""] = parts as [string, string, string];
    header = b64urlJson(h);
    payload = b64urlJson(p);
  } catch {
    return reject("malformed");
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") return reject("bad_header");

  let valid: boolean;
  try {
    const certs = `https://${config.teamDomain}/cdn-cgi/access/certs`;
    let jwk = (await keysFor(certs, now, fetcher, false)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await keysFor(certs, now, fetcher, true)).find((k) => k.kid === header.kid); // keys rotate
    if (!jwk) return reject("unknown_key");
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(s), new TextEncoder().encode(`${h}.${p}`));
  } catch {
    return reject("certs_error");
  }
  if (!valid) return reject("bad_signature");

  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (payload.iss !== `https://${config.teamDomain}`) return reject("wrong_issuer");
  if (!aud.includes(config.aud)) return reject("wrong_audience");
  if (typeof payload.exp !== "number" || payload.exp <= now) return reject("expired");
  if (typeof payload.nbf === "number" && payload.nbf > now + 60) return reject("not_yet_valid");
  const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  return config.emails.includes(email) ? { ok: true, email } : reject("email_not_allowed");
}
