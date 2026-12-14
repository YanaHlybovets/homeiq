import { describe, expect, it } from "vitest";
import {
  calculateEntry,
  entryTotalKop,
  isBefore,
  lineAmountKop,
  previousValue,
  recalcChain,
  tariffOn,
  type CalcInput,
  type MeterInfo,
  type PastReading,
  type SavedReading,
  type Tariff,
} from "../src/shared/calc.ts";

// Helpers: write test data in human units, store as integers.
const milli = (units: number) => Math.round(units * 1000);
const e4 = (uah: number) => Math.round(uah * 10000);
const single = (id: number, label: string, initial: number | null = 0): MeterInfo => ({ id, label, initial: { single: initial === null ? null : milli(initial) } });
const dayNight = (id: number, label: string, day: number, night: number): MeterInfo => ({ id, label, initial: { day: milli(day), night: milli(night) } });
const tariff = (zone: Tariff["zone"], uah: number, effectiveFrom = "2020-01-01"): Tariff => ({ zone, priceE4: e4(uah), effectiveFrom });

function ok(input: CalcInput) {
  const result = calculateEntry(input);
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.issues)}`);
  return result;
}

describe("lineAmountKop", () => {
  it("multiplies consumption by price and returns kopecks", () => {
    expect(lineAmountKop(milli(5.5), e4(30))).toBe(16500);
  });

  it("rounds half away from zero: 0.333 m³ × 30.17 = 10.04661 → 10.05 UAH", () => {
    expect(lineAmountKop(333, 301700)).toBe(1005);
  });

  it("rounds an exact half up, and a negative half down", () => {
    // 0.001 × 5.0000 UAH = 0.005 UAH = 0.5 kop
    expect(lineAmountKop(1, 50000)).toBe(1);
    expect(lineAmountKop(-1, 50000)).toBe(-1);
    // 0.001 × 4.9999 UAH = 0.49999 kop → 0
    expect(lineAmountKop(1, 49999)).toBe(0);
  });

  it("stays exact for very large values", () => {
    // 9,999,999.999 units × 999.9999 UAH, still an exact integer of kopecks
    expect(lineAmountKop(9_999_999_999, 9_999_999)).toBe(999_999_899_900);
  });

  it("rejects non-integers", () => {
    expect(() => lineAmountKop(1.5, 100)).toThrow(RangeError);
  });
});

describe("isBefore", () => {
  it("orders by date, then entry id; an unsaved entry sorts last on its date", () => {
    expect(isBefore({ checkedOn: "2026-01-01", entryId: 9 }, { checkedOn: "2026-01-02", entryId: 1 })).toBe(true);
    expect(isBefore({ checkedOn: "2026-01-01", entryId: 1 }, { checkedOn: "2026-01-01", entryId: 2 })).toBe(true);
    expect(isBefore({ checkedOn: "2026-01-01", entryId: 2 }, { checkedOn: "2026-01-01", entryId: 2 })).toBe(false);
    expect(isBefore({ checkedOn: "2026-01-01", entryId: 99 }, { checkedOn: "2026-01-01" })).toBe(true);
  });
});

describe("previousValue", () => {
  const meter = single(1, "Кухня", 100);
  const history: PastReading[] = [
    { entryId: 1, checkedOn: "2026-01-10", meterId: 1, zone: "single", valueMilli: milli(110) },
    { entryId: 2, checkedOn: "2026-02-10", meterId: 1, zone: "single", valueMilli: milli(120) },
    { entryId: 3, checkedOn: "2026-02-10", meterId: 2, zone: "single", valueMilli: milli(999) }, // other meter
  ];

  it("uses the meter's initial value for its first reading", () => {
    expect(previousValue(meter, "single", { checkedOn: "2026-01-05" }, history)).toEqual({ valueMilli: milli(100), source: { kind: "initial" } });
  });

  it("uses the latest reading strictly before the date, of the same meter", () => {
    expect(previousValue(meter, "single", { checkedOn: "2026-03-01" }, history)?.valueMilli).toBe(milli(120));
    expect(previousValue(meter, "single", { checkedOn: "2026-02-10", entryId: 2 }, history)?.valueMilli).toBe(milli(110));
  });

  it("returns null when there is no reading and no initial value", () => {
    expect(previousValue(single(5, "X", null), "single", { checkedOn: "2026-01-01" }, [])).toBeNull();
  });
});

describe("tariffOn", () => {
  const tariffs = [tariff("single", 25, "2025-01-01"), tariff("single", 30, "2026-03-01"), tariff("day", 4.32, "2025-01-01")];

  it("uses the tariff with the latest effective date on or before the check date", () => {
    expect(tariffOn(tariffs, "single", "2026-02-28")?.priceE4).toBe(e4(25));
    expect(tariffOn(tariffs, "single", "2026-03-01")?.priceE4).toBe(e4(30));
    expect(tariffOn(tariffs, "single", "2027-01-01")?.priceE4).toBe(e4(30));
  });

  it("returns null before the first tariff or for a zone without one", () => {
    expect(tariffOn(tariffs, "single", "2024-12-31")).toBeNull();
    expect(tariffOn(tariffs, "night", "2026-01-01")).toBeNull();
  });
});

describe("calculateEntry: plan examples (section 5)", () => {
  it("cold water: prev 120.500, cur 126.000, tariff 30.00 → 165.00 UAH", () => {
    const meter = single(1, "Основний", 0);
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [meter],
      readings: [{ meterId: 1, zone: "single", valueMilli: milli(126) }],
      history: [{ entryId: 1, checkedOn: "2026-11-03", meterId: 1, zone: "single", valueMilli: milli(120.5) }],
      tariffs: [tariff("single", 30)],
    });
    expect(r.totalKop).toBe(16500);
    expect(r.lines[0]).toMatchObject({ prevMilli: 120500, valueMilli: 126000, consumptionMilli: 5500, priceE4: 300000, amountKop: 16500 });
  });

  it("two cold-water meters in one flat (kitchen +3.000, bathroom +4.000) at 30.00 → 210.00 UAH", () => {
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(1, "Кухня", 50), single(2, "Ванна", 80)],
      readings: [
        { meterId: 1, zone: "single", valueMilli: milli(53) },
        { meterId: 2, zone: "single", valueMilli: milli(84) },
      ],
      history: [],
      tariffs: [tariff("single", 30)],
    });
    expect(r.lines.map((l) => [l.meterId, l.consumptionMilli, l.amountKop])).toEqual([
      [1, 3000, 9000],
      [2, 4000, 12000],
    ]);
    expect(r.totalKop).toBe(21000);
  });

  it("electricity day/night: day 1000 → 1150 at 4.32, night 500 → 560 at 2.16 → 777.60 UAH", () => {
    const r = ok({
      method: "meter_day_night",
      checkedOn: "2026-12-03",
      meters: [dayNight(1, "Основний", 1000, 500)],
      readings: [
        { meterId: 1, zone: "day", valueMilli: milli(1150) },
        { meterId: 1, zone: "night", valueMilli: milli(560) },
      ],
      history: [],
      tariffs: [tariff("day", 4.32), tariff("night", 2.16)],
    });
    expect(r.lines.map((l) => [l.zone, l.amountKop])).toEqual([
      ["day", 64800],
      ["night", 12960],
    ]);
    expect(r.totalKop).toBe(77760);
  });

  it("single-rate electricity in another flat: 2000 → 2100 at 4.32 → 432.00 UAH", () => {
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(7, "Основний", 2000)],
      readings: [{ meterId: 7, zone: "single", valueMilli: milli(2100) }],
      history: [],
      tariffs: [tariff("single", 4.32)],
    });
    expect(r.totalKop).toBe(43200);
  });

  it("tariff change: before the new effective date uses the old price, on or after it the new one", () => {
    const base = {
      method: "meter_single" as const,
      meters: [single(1, "Кухня", 100)],
      readings: [{ meterId: 1, zone: "single" as const, valueMilli: milli(110) }],
      history: [],
      tariffs: [tariff("single", 25, "2025-01-01"), tariff("single", 30, "2026-03-01")],
    };
    expect(ok({ ...base, checkedOn: "2026-02-28" }).totalKop).toBe(25000);
    expect(ok({ ...base, checkedOn: "2026-03-01" }).totalKop).toBe(30000);
  });

  it("the first reading of a meter uses its initial value as the previous value", () => {
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(1, "Кухня", 120.5)],
      readings: [{ meterId: 1, zone: "single", valueMilli: milli(126) }],
      history: [],
      tariffs: [tariff("single", 30)],
    });
    expect(r.lines[0]).toMatchObject({ prevMilli: 120500, prevSource: { kind: "initial" } });
    expect(r.totalKop).toBe(16500);
  });

  it("negative consumption is a validation error (meter replaced?)", () => {
    const r = calculateEntry({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(1, "Кухня", 0)],
      readings: [{ meterId: 1, zone: "single", valueMilli: milli(119) }],
      history: [{ entryId: 1, checkedOn: "2026-11-03", meterId: 1, zone: "single", valueMilli: milli(120.5) }],
      tariffs: [tariff("single", 30)],
    });
    expect(r).toEqual({
      ok: false,
      issues: [{ code: "negative_consumption", meterId: 1, zone: "single", prevMilli: 120500, valueMilli: 119000 }],
    });
  });

  it("rounding: 0.333 m³ × 30.17 → 10.05 UAH", () => {
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(1, "Кухня", 10)],
      readings: [{ meterId: 1, zone: "single", valueMilli: 10333 }],
      history: [],
      tariffs: [tariff("single", 30.17)],
    });
    expect(r.totalKop).toBe(1005);
  });
});

describe("calculateEntry: more cases", () => {
  it("rounds each line before adding (two meters at 0.333 × 30.17 = 10.05 + 10.05)", () => {
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(1, "Кухня", 0), single(2, "Ванна", 0)],
      readings: [
        { meterId: 1, zone: "single", valueMilli: 333 },
        { meterId: 2, zone: "single", valueMilli: 333 },
      ],
      history: [],
      tariffs: [tariff("single", 30.17)],
    });
    // Rounded once on the sum it would be 0.666 × 30.17 = 20.09; per line it is 20.10.
    expect(r.totalKop).toBe(2010);
  });

  it("two day/night meters are added together", () => {
    const r = ok({
      method: "meter_day_night",
      checkedOn: "2026-12-03",
      meters: [dayNight(1, "Квартира", 1000, 500), dayNight(2, "Бойлер", 0, 0)],
      readings: [
        { meterId: 1, zone: "day", valueMilli: milli(1150) },
        { meterId: 1, zone: "night", valueMilli: milli(560) },
        { meterId: 2, zone: "day", valueMilli: milli(10) },
        { meterId: 2, zone: "night", valueMilli: milli(20) },
      ],
      history: [],
      tariffs: [tariff("day", 4.32), tariff("night", 2.16)],
    });
    // 777.60 + 10 × 4.32 + 20 × 2.16 = 777.60 + 43.20 + 43.20
    expect(r.totalKop).toBe(86400);
  });

  it("zero consumption is fine and costs nothing", () => {
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(1, "Кухня", 50)],
      readings: [{ meterId: 1, zone: "single", valueMilli: milli(50) }],
      history: [],
      tariffs: [tariff("single", 30)],
    });
    expect(r.totalKop).toBe(0);
  });

  it("blocks saving without a tariff for the date", () => {
    const r = calculateEntry({
      method: "meter_day_night",
      checkedOn: "2026-12-03",
      meters: [dayNight(1, "Основний", 0, 0)],
      readings: [
        { meterId: 1, zone: "day", valueMilli: 1 },
        { meterId: 1, zone: "night", valueMilli: 1 },
      ],
      history: [],
      tariffs: [tariff("day", 4.32), tariff("night", 2.16, "2027-01-01")],
    });
    expect(r).toEqual({ ok: false, issues: [{ code: "no_tariff", zone: "night" }] });
  });

  it("reports every problem at once: missing reading, unknown meter, no initial value", () => {
    const r = calculateEntry({
      method: "meter_single",
      checkedOn: "2026-12-03",
      meters: [single(1, "Кухня", 0), single(2, "Ванна", null)],
      readings: [
        { meterId: 2, zone: "single", valueMilli: 1 },
        { meterId: 3, zone: "single", valueMilli: 1 },
        { meterId: 2, zone: "day", valueMilli: 1 },
      ],
      history: [],
      tariffs: [tariff("single", 30)],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toEqual(
      expect.arrayContaining([
        { code: "unexpected_reading", meterId: 3, zone: "single" },
        { code: "unexpected_reading", meterId: 2, zone: "day" },
        { code: "missing_reading", meterId: 1, zone: "single" },
        { code: "no_initial_value", meterId: 2, zone: "single" },
      ]),
    );
    expect(r.issues).toHaveLength(4);
  });

  it("when recalculating a saved entry, ignores its own and later readings", () => {
    const history: PastReading[] = [
      { entryId: 1, checkedOn: "2026-10-01", meterId: 1, zone: "single", valueMilli: milli(110) },
      { entryId: 2, checkedOn: "2026-11-01", meterId: 1, zone: "single", valueMilli: milli(120) },
      { entryId: 3, checkedOn: "2026-12-01", meterId: 1, zone: "single", valueMilli: milli(130) },
    ];
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-11-01",
      entryId: 2,
      meters: [single(1, "Кухня", 100)],
      readings: [{ meterId: 1, zone: "single", valueMilli: milli(125) }],
      history,
      tariffs: [tariff("single", 30)],
    });
    expect(r.lines[0]).toMatchObject({ prevMilli: milli(110), consumptionMilli: milli(15), prevSource: { kind: "reading", entryId: 1 } });
  });

  it("a replacement meter starts from its own initial value", () => {
    // Old meter 1 read 999 before replacement; the new meter 2 was installed at 0.
    const history: PastReading[] = [{ entryId: 1, checkedOn: "2026-10-01", meterId: 1, zone: "single", valueMilli: milli(999) }];
    const r = ok({
      method: "meter_single",
      checkedOn: "2026-11-01",
      meters: [single(2, "Кухня (новий)", 0)],
      readings: [{ meterId: 2, zone: "single", valueMilli: milli(2) }],
      history,
      tariffs: [tariff("single", 30)],
    });
    expect(r.totalKop).toBe(6000);
  });
});

describe("recalcChain: editing or deleting a past entry", () => {
  // Kitchen cold-water meter, initial 100, tariff snapshots differ per entry.
  const saved = (entryId: number, checkedOn: string, value: number, prev: number, price: number): SavedReading => ({
    readingId: entryId * 10,
    entryId,
    checkedOn,
    meterId: 1,
    zone: "single",
    valueMilli: milli(value),
    prevValueMilli: milli(prev),
    priceE4: e4(price),
    consumptionMilli: milli(value - prev),
    lineAmountKop: lineAmountKop(milli(value - prev), e4(price)),
  });
  const jan = saved(1, "2026-01-10", 110, 100, 25);
  const feb = saved(2, "2026-02-10", 120, 110, 25);
  const mar = saved(3, "2026-03-10", 130, 120, 30);

  it("an unchanged chain needs no updates", () => {
    expect(recalcChain([jan, feb, mar], milli(100))).toEqual({ ok: true, updated: [] });
  });

  it("editing a middle entry recalculates the following entry with its own tariff snapshot", () => {
    const febEdited = { ...feb, valueMilli: milli(118), consumptionMilli: milli(8), lineAmountKop: 20000 };
    const r = recalcChain([jan, febEdited, mar], milli(100));
    expect(r).toEqual({
      ok: true,
      updated: [{ ...mar, prevValueMilli: milli(118), consumptionMilli: milli(12), lineAmountKop: 36000 }],
    });
  });

  it("deleting an entry makes the next one count from the entry before it", () => {
    const r = recalcChain([jan, mar], milli(100)); // feb deleted
    expect(r).toEqual({
      ok: true,
      updated: [{ ...mar, prevValueMilli: milli(110), consumptionMilli: milli(20), lineAmountKop: 60000 }],
    });
  });

  it("deleting the first entry makes the next one count from the initial value", () => {
    const r = recalcChain([feb, mar], milli(100)); // jan deleted
    expect(r.ok && r.updated.map((u) => [u.entryId, u.prevValueMilli, u.lineAmountKop])).toEqual([[2, milli(100), 50000]]);
  });

  it("order of the input doesn't matter", () => {
    const febEdited = { ...feb, valueMilli: milli(118) };
    expect(recalcChain([mar, febEdited, jan], milli(100))).toEqual(recalcChain([jan, febEdited, mar], milli(100)));
  });

  it("blocks an edit that would make the next consumption negative", () => {
    const febTooHigh = { ...feb, valueMilli: milli(135) };
    expect(recalcChain([jan, febTooHigh, mar], milli(100))).toEqual({
      ok: false,
      entryId: 3,
      issue: { code: "negative_consumption", meterId: 1, zone: "single", prevMilli: milli(135), valueMilli: milli(130) },
    });
  });

  it("an entry's amount is the sum of its lines", () => {
    expect(entryTotalKop([{ lineAmountKop: 9000 }, { lineAmountKop: 12000 }])).toBe(21000);
    expect(entryTotalKop([])).toBe(0);
  });
});
