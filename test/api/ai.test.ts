import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import type { EntrySaved, Flat, FlatService, Meter, MeterReading } from "../../src/shared/types.ts";
import { aiDeps, buildPrompt, checkReading, extractAnswer } from "../../src/worker/ai.ts";
import app from "../../src/worker/index.ts";
import { kindId, ok } from "./client.ts";

const realRun = aiDeps.run;
afterEach(() => {
  aiDeps.run = realRun;
});
const IMAGE = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
const devEnv = (extra: Record<string, unknown> = {}) => ({ ...env, ENVIRONMENT: "dev", DEV_USER_EMAIL: "owner@example.com", ...extra });

async function read(body: object, extra: Record<string, unknown> = {}) {
  const res = await app.request("/api/ai/read-meter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, devEnv(extra));
  return { status: res.status, body: (await res.json()) as MeterReading & { error?: string } };
}

async function waterMeter() {
  const flat = await ok<Flat>("POST", "/flats", { name: "AI" });
  const service = await ok<FlatService>("POST", "/services", { flat_id: flat.id, bill_kind_id: await kindId("cold_water") });
  const meter = await ok<Meter>("POST", "/meters", { flat_service_id: service.id, label: "Кухня", installed_on: "2025-01-01", initial_single_milli: 100_000 });
  await ok("POST", "/tariffs", { flat_service_id: service.id, zone: "single", price_e4: 300_000, effective_from: "2025-01-01" });
  return { service, meter };
}

describe("checkReading", () => {
  const a = (value: string, confidence = "high") => ({ value, confidence, notes: "" });
  it("accepts a plausible reading with the model's confidence", () => {
    expect(checkReading(a("126.354"), 120_500, 5_000)).toMatchObject({ value_milli: 126_354, confidence: "high", reason: null });
    expect(checkReading(a("126,354", "medium"), null, null)).toMatchObject({ value_milli: 126_354, confidence: "medium" });
  });
  it("flags a value below the previous reading", () => {
    expect(checkReading(a("119.000"), 120_500, 5_000)).toMatchObject({ value_milli: 119_000, confidence: "low", reason: "below_previous" });
  });
  it("flags a jump over 10× the average monthly consumption", () => {
    expect(checkReading(a("180.000"), 120_500, 5_000)).toMatchObject({ confidence: "low", reason: "implausible_jump" }); // +59.5 m³ vs 5 m³/month
    expect(checkReading(a("170.000"), 120_500, 5_000)).toMatchObject({ confidence: "high", reason: null }); // +49.5: under 10×
  });
  it("flags unreadable answers and keeps at most 3 decimals", () => {
    expect(checkReading(a(""), null, null)).toMatchObject({ value_milli: null, reason: "unreadable" });
    expect(checkReading(a("12a.5"), null, null)).toMatchObject({ value_milli: null, reason: "unreadable" });
    expect(checkReading(a("126.3549"), null, null)).toMatchObject({ value_milli: 126_354, confidence: "low", reason: "too_many_decimals" });
  });
  it("never trusts an unknown confidence word", () => {
    expect(checkReading(a("1.5", "certain"), null, null).confidence).toBe("low");
  });
});

describe("extractAnswer", () => {
  it("reads the answer whatever shape the model returns", () => {
    const want = { value: "1.5", confidence: "high", notes: "n" };
    expect(extractAnswer({ response: want })).toEqual(want);
    expect(extractAnswer({ response: `Here: ${JSON.stringify(want)}` })).toEqual(want);
    expect(extractAnswer({ choices: [{ message: { content: JSON.stringify(want) } }] })).toEqual(want);
    expect(extractAnswer({ response: "no json here" })).toBeNull();
  });
});

describe("buildPrompt", () => {
  it("explains black/red digits for water and T1/T2 for day/night electricity", () => {
    expect(buildPrompt("m3", "single")).toMatch(/BLACK.*whole.*RED.*decimals/s);
    expect(buildPrompt("kwh", "day")).toContain("T1");
    expect(buildPrompt("kwh", "night")).toContain("T2");
  });
});

describe("POST /api/ai/read-meter", () => {
  it("sends the photo to the configured model and returns a checked suggestion", async () => {
    const { meter } = await waterMeter();
    let seen: { model: string; input: any } | null = null;
    aiDeps.run = async (_env, model, input) => {
      seen = { model, input };
      return { response: { value: "126.354", confidence: "high", notes: "black 00126, red 354" } };
    };
    const res = await read({ image: IMAGE, meter_id: meter.id, zone: "single", prev_milli: 120_500 });
    expect(res).toEqual({ status: 200, body: { value_milli: 126_354, raw: "126.354", confidence: "high", reason: null, notes: "black 00126, red 354" } });
    expect(seen!.model).toBe("@cf/qwen/qwen3.8-27b");
    expect(JSON.stringify(seen!.input)).toContain(IMAGE);
    expect(seen!.input.response_format.type).toBe("json_schema");
  });

  it("uses this meter's own history for the plausibility check", async () => {
    const { service, meter } = await waterMeter();
    // Two months of about 5 m³.
    await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-01-05", readings: [{ meter_id: meter.id, zone: "single", value_milli: 105_000 }] });
    await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-02-05", readings: [{ meter_id: meter.id, zone: "single", value_milli: 110_000 }] });
    aiDeps.run = async () => ({ response: { value: "1100.000", confidence: "high", notes: "" } }); // a digit too many
    const res = await read({ image: IMAGE, meter_id: meter.id, zone: "single", prev_milli: 110_000 });
    expect(res.body).toMatchObject({ value_milli: 1_100_000, confidence: "low", reason: "implausible_jump" });
  });

  it("stops at the daily cap, and counts calls per day", async () => {
    const { meter } = await waterMeter();
    await env.DB.prepare("DELETE FROM ai_usage").run(); // earlier tests in this file used some of today's calls
    aiDeps.run = async () => ({ response: { value: "101.000", confidence: "high", notes: "" } });
    const body = { image: IMAGE, meter_id: meter.id, zone: "single", prev_milli: 100_000 };
    expect((await read(body, { AI_DAILY_CAP: "2" })).status).toBe(200);
    expect((await read(body, { AI_DAILY_CAP: "2" })).status).toBe(200);
    expect(await read(body, { AI_DAILY_CAP: "2" })).toEqual({ status: 429, body: { error: "ai_daily_cap", cap: 2 } });
    const status = await app.request("/api/ai/status", {}, devEnv({ AI_DAILY_CAP: "2" }));
    expect(await status.json()).toEqual({ used: 2, cap: 2, remaining: 0 });
    // A cap of 0 turns the feature off.
    expect((await read(body, { AI_DAILY_CAP: "0" })).status).toBe(429);
  });

  it("answers 503 when the model fails (e.g. free allocation used up), so the form falls back to typing", async () => {
    const { meter } = await waterMeter();
    aiDeps.run = async () => {
      throw new Error("3036: Account limited");
    };
    const res = await read({ image: IMAGE, meter_id: meter.id, zone: "single", prev_milli: null });
    expect(res).toEqual({ status: 503, body: { error: "ai_unavailable" } });
  });

  it("returns 'unreadable' for an answer it can't parse", async () => {
    const { meter } = await waterMeter();
    aiDeps.run = async () => ({ response: "I can't see a meter" });
    expect((await read({ image: IMAGE, meter_id: meter.id, zone: "single", prev_milli: null })).body).toMatchObject({ value_milli: null, reason: "unreadable" });
  });

  it("rejects something that isn't an image, and unknown meters", async () => {
    const { meter } = await waterMeter();
    aiDeps.run = async () => {
      throw new Error("must not be called");
    };
    expect((await read({ image: "data:text/html;base64,PGgxPg==", meter_id: meter.id, zone: "single", prev_milli: null })).status).toBe(400);
    expect((await read({ image: IMAGE, meter_id: 999_999, zone: "single", prev_milli: null })).body).toMatchObject({ error: "validation_error" });
  });
});
