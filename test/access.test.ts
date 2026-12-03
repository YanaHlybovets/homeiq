import { beforeEach, describe, expect, it } from "vitest";
import { clearJwksCache, parseEmails, verifyAccessJwt } from "../src/worker/access.ts";
import { AUD, TEAM, makeSigner } from "./helpers.ts";

const config = { teamDomain: TEAM, aud: AUD, emails: ["owner@example.com", "mom@example.com"] };

describe("verifyAccessJwt", () => {
  beforeEach(() => clearJwksCache());

  it("accepts a valid token and returns the lowercase email", async () => {
    const s = await makeSigner();
    const token = await s.sign({ email: "Owner@Example.com" });
    expect(await verifyAccessJwt(token, config, undefined, s.fetcher)).toBe("owner@example.com");
  });

  it("rejects an email that is not on the allowlist", async () => {
    const s = await makeSigner();
    expect(await verifyAccessJwt(await s.sign({ email: "stranger@example.com" }), config, undefined, s.fetcher)).toBeNull();
  });

  it("rejects a wrong audience, issuer, or an expired token", async () => {
    const s = await makeSigner();
    const now = Math.floor(Date.now() / 1000);
    const email = "owner@example.com";
    expect(await verifyAccessJwt(await s.sign({ email, aud: ["other-app"] }), config, undefined, s.fetcher)).toBeNull();
    expect(await verifyAccessJwt(await s.sign({ email, iss: "https://evil.cloudflareaccess.com" }), config, undefined, s.fetcher)).toBeNull();
    expect(await verifyAccessJwt(await s.sign({ email, exp: now - 1 }), config, undefined, s.fetcher)).toBeNull();
  });

  it("rejects a token signed by a different key", async () => {
    const real = await makeSigner();
    const forger = await makeSigner();
    const token = await forger.sign({ email: "owner@example.com" });
    expect(await verifyAccessJwt(token, config, undefined, real.fetcher)).toBeNull();
  });

  it("rejects a tampered payload", async () => {
    const s = await makeSigner();
    const [h, , sig] = (await s.sign({ email: "stranger@example.com" })).split(".");
    const other = (await s.sign({ email: "owner@example.com" })).split(".")[1];
    expect(await verifyAccessJwt(`${h}.${other}.${sig}`, config, undefined, s.fetcher)).toBeNull();
  });

  it("rejects alg=none and garbage", async () => {
    const s = await makeSigner();
    expect(await verifyAccessJwt(await s.sign({ email: "owner@example.com" }, { alg: "none" }), config, undefined, s.fetcher)).toBeNull();
    expect(await verifyAccessJwt("not-a-jwt", config, undefined, s.fetcher)).toBeNull();
  });

  it("rejects everything when Access is not configured", async () => {
    const s = await makeSigner();
    const token = await s.sign({ email: "owner@example.com" });
    expect(await verifyAccessJwt(token, { ...config, aud: "" }, undefined, s.fetcher)).toBeNull();
    expect(await verifyAccessJwt(token, { ...config, emails: [] }, undefined, s.fetcher)).toBeNull();
  });

  it("caches the certificates", async () => {
    const s = await makeSigner();
    const token = await s.sign({ email: "owner@example.com" });
    await verifyAccessJwt(token, config, undefined, s.fetcher);
    await verifyAccessJwt(token, config, undefined, s.fetcher);
    expect(s.certsCalls()).toBe(1);
  });
});

describe("parseEmails", () => {
  it("trims, lowercases and drops empty items", () => {
    expect(parseEmails(" A@x.com, ,b@Y.com ")).toEqual(["a@x.com", "b@y.com"]);
    expect(parseEmails(undefined)).toEqual([]);
  });
});
