import { beforeEach, describe, expect, it } from "vitest";
import { clearJwksCache, parseEmails, verifyAccessJwt } from "../src/worker/access.ts";
import { AUD, TEAM, makeSigner } from "./helpers.ts";

const rejected = (reason: string) => ({ ok: false, reason });

const config = { teamDomain: TEAM, aud: AUD, emails: ["owner@example.com", "mom@example.com"] };

describe("verifyAccessJwt", () => {
  beforeEach(() => clearJwksCache());

  it("accepts a valid token and returns the lowercase email", async () => {
    const s = await makeSigner();
    const token = await s.sign({ email: "Owner@Example.com" });
    expect(await verifyAccessJwt(token, config, undefined, s.fetcher)).toEqual({ ok: true, email: "owner@example.com" });
  });

  it("rejects an email that is not on the allowlist", async () => {
    const s = await makeSigner();
    expect(await verifyAccessJwt(await s.sign({ email: "stranger@example.com" }), config, undefined, s.fetcher)).toEqual(rejected("email_not_allowed"));
  });

  it("rejects a wrong audience, issuer, or an expired token", async () => {
    const s = await makeSigner();
    const now = Math.floor(Date.now() / 1000);
    const email = "owner@example.com";
    expect(await verifyAccessJwt(await s.sign({ email, aud: ["other-app"] }), config, undefined, s.fetcher)).toEqual(rejected("wrong_audience"));
    expect(await verifyAccessJwt(await s.sign({ email, iss: "https://evil.cloudflareaccess.com" }), config, undefined, s.fetcher)).toEqual(rejected("wrong_issuer"));
    expect(await verifyAccessJwt(await s.sign({ email, exp: now - 1 }), config, undefined, s.fetcher)).toEqual(rejected("expired"));
  });

  it("rejects a token signed by a different key", async () => {
    const real = await makeSigner();
    const forger = await makeSigner();
    const token = await forger.sign({ email: "owner@example.com" });
    expect(await verifyAccessJwt(token, config, undefined, real.fetcher)).toEqual(rejected("bad_signature"));
  });

  it("rejects a tampered payload", async () => {
    const s = await makeSigner();
    const [h, , sig] = (await s.sign({ email: "stranger@example.com" })).split(".");
    const other = (await s.sign({ email: "owner@example.com" })).split(".")[1];
    expect(await verifyAccessJwt(`${h}.${other}.${sig}`, config, undefined, s.fetcher)).toEqual(rejected("bad_signature"));
  });

  it("rejects alg=none and garbage", async () => {
    const s = await makeSigner();
    expect(await verifyAccessJwt(await s.sign({ email: "owner@example.com" }, { alg: "none" }), config, undefined, s.fetcher)).toEqual(rejected("bad_header"));
    expect(await verifyAccessJwt("not-a-jwt", config, undefined, s.fetcher)).toEqual(rejected("malformed"));
    expect(await verifyAccessJwt("a.b.c", config, undefined, s.fetcher)).toEqual(rejected("malformed"));
  });

  it("rejects everything when Access is not configured", async () => {
    const s = await makeSigner();
    const token = await s.sign({ email: "owner@example.com" });
    expect(await verifyAccessJwt(token, { ...config, aud: "" }, undefined, s.fetcher)).toEqual(rejected("not_configured"));
    expect(await verifyAccessJwt(token, { ...config, emails: [] }, undefined, s.fetcher)).toEqual(rejected("not_configured"));
  });

  it("reports a token signed by a key the team doesn't have", async () => {
    const s = await makeSigner();
    const token = await s.sign({ email: "owner@example.com" }, { kid: "rotated-away" });
    expect(await verifyAccessJwt(token, config, undefined, s.fetcher)).toEqual(rejected("unknown_key"));
  });

  it("reports a failure to fetch the certificates", async () => {
    const s = await makeSigner();
    const token = await s.sign({ email: "owner@example.com" });
    const failing = async () => {
      throw new Error("down");
    };
    expect(await verifyAccessJwt(token, config, undefined, failing)).toEqual(rejected("certs_error"));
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

  it("tolerates quotes or angle brackets typed around the list or items", () => {
    expect(parseEmails('"a@x.com, b@y.com"')).toEqual(["a@x.com", "b@y.com"]);
    expect(parseEmails("'A@x.com', <b@y.com>")).toEqual(["a@x.com", "b@y.com"]);
  });
});
