// Builds real RS256 tokens shaped like Cloudflare Access ones, signed with a
// key generated per test run, plus a fake certs endpoint that serves its public half.
import type { JwksFetcher } from "../src/worker/access.ts";

export const TEAM = "test-team.cloudflareaccess.com";
export const AUD = "test-aud";
export const KID = "test-kid";

const enc = (v: unknown) =>
  btoa(typeof v === "string" ? v : JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function makeSigner() {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  let certsCalls = 0;
  const fetcher: JwksFetcher = async (url) => {
    if (url !== `https://${TEAM}/cdn-cgi/access/certs`) throw new Error(`unexpected url ${url}`);
    certsCalls++;
    return { keys: [{ ...pub, kid: KID }] };
  };

  async function sign(claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const h = enc({ alg: "RS256", kid: KID, typ: "JWT", ...header });
    const p = enc({ iss: `https://${TEAM}`, aud: [AUD], iat: now, nbf: now, exp: now + 3600, ...claims });
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${h}.${p}`)));
    return `${h}.${p}.${enc(String.fromCharCode(...sig))}`;
  }

  return { sign, fetcher, certsCalls: () => certsCalls };
}
