/// <reference types="vite/client" />
// Every UI text exists in both languages, and every key the code asks for exists.
import { describe, expect, it } from "vitest";
import en from "../src/web/i18n/en.json";
import uk from "../src/web/i18n/uk.json";

const sources = import.meta.glob("../src/web/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

type Tree = { [k: string]: string | Tree };
const flatten = (t: Tree, prefix = ""): string[] =>
  Object.entries(t).flatMap(([k, v]) => (typeof v === "string" ? [`${prefix}${k}`] : flatten(v, `${prefix}${k}.`)));
// Plural forms differ per language (uk: one/few/many/other, en: one/other); compare base keys.
const base = (keys: string[]) => new Set(keys.map((k) => k.replace(/_(zero|one|two|few|many|other)$/, "")));
const ukKeys = base(flatten(uk as Tree));
const enKeys = base(flatten(en as Tree));

describe("translations", () => {
  it("Ukrainian and English have the same keys", () => {
    expect([...ukKeys].filter((k) => !enKeys.has(k))).toEqual([]);
    expect([...enKeys].filter((k) => !ukKeys.has(k))).toEqual([]);
  });

  it("Ukrainian has all four plural forms wherever it has plurals", () => {
    const keys = flatten(uk as Tree);
    const plural = new Set(keys.filter((k) => /_(one|few|many|other)$/.test(k)).map((k) => k.replace(/_\w+$/, "")));
    for (const p of plural) for (const form of ["one", "few", "many", "other"]) expect(keys, `${p}_${form}`).toContain(`${p}_${form}`);
  });

  it("every literal key used in the code exists", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10);
    const used = new Set<string>();
    for (const src of Object.values(sources)) for (const m of src.matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(50);
    expect([...used].filter((k) => !ukKeys.has(k))).toEqual([]);
  });

  it("keys built from values exist for every value", () => {
    const dynamic: [string, string[]][] = [
      ["methods", ["meter_single", "meter_day_night", "manual_amount"]],
      ["units", ["m3", "kwh"]],
      ["zones", ["single", "day", "night"]],
    ];
    for (const [group, values] of dynamic) for (const v of values) expect(ukKeys.has(`${group}.${v}`), `${group}.${v}`).toBe(true);
    // Every error code the API can answer with has a message.
    const apiSources = import.meta.glob("../src/worker/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const codes = new Set<string>();
    for (const src of Object.values(apiSources)) for (const m of src.matchAll(/HttpError\(\d{3}, "([a-z_]+)"/g)) codes.add(m[1]!);
    expect(codes.size).toBeGreaterThan(5);
    expect([...codes].filter((c) => !ukKeys.has(`errors.${c}`))).toEqual([]);
  });
});
