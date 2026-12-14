// The bill calculation engine (docs/plan.md, section 5).
// Pure functions only: no database, no HTTP. Every value is an integer:
//   values and consumption in thousandths of a unit (milli),
//   prices in 1/10,000 UAH per unit (e4), amounts in kopecks (kop).

export type Zone = "single" | "day" | "night";
export type CalcMethod = "meter_single" | "meter_day_night" | "manual_amount";

/** Which zones each meter of a service is read in. */
export const ZONES_BY_METHOD: Readonly<Record<CalcMethod, readonly Zone[]>> = {
  meter_single: ["single"],
  meter_day_night: ["day", "night"],
  manual_amount: [],
};

/** Where an entry sits in time. A new, unsaved entry has no id and sorts after saved entries on the same date. */
export interface Position {
  checkedOn: string; // YYYY-MM-DD
  entryId?: number;
}

/** True when `a` comes strictly before `b` (by date, then by entry id). */
export function isBefore(a: Position, b: Position): boolean {
  if (a.checkedOn !== b.checkedOn) return a.checkedOn < b.checkedOn;
  const ai = a.entryId ?? Number.POSITIVE_INFINITY;
  const bi = b.entryId ?? Number.POSITIVE_INFINITY;
  return ai < bi;
}

// ---------------------------------------------------------------- amounts

const E4_MILLI_TO_KOP = 100_000n; // milli (1e-3) x e4 (1e-4 UAH) = 1e-7 UAH; 1 kop = 1e-2 UAH

/**
 * consumption x price, rounded to whole kopecks, half away from zero.
 * BigInt keeps the intermediate product exact however large the numbers get.
 */
export function lineAmountKop(consumptionMilli: number, priceE4: number): number {
  assertInt(consumptionMilli, "consumptionMilli");
  assertInt(priceE4, "priceE4");
  const product = BigInt(consumptionMilli) * BigInt(priceE4);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  let kop = abs / E4_MILLI_TO_KOP;
  if ((abs % E4_MILLI_TO_KOP) * 2n >= E4_MILLI_TO_KOP) kop += 1n;
  return Number(negative ? -kop : kop);
}

function assertInt(n: number, name: string): void {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${name} must be a safe integer, got ${n}`);
}

// ---------------------------------------------------------------- lookups

export interface MeterInfo {
  id: number;
  label: string;
  /** Starting values (milli) per zone, from when the meter was installed. */
  initial: Partial<Record<Zone, number | null>>;
}

/** A saved reading of some meter, used to find previous values. Pass only non-deleted entries. */
export interface PastReading {
  entryId: number;
  checkedOn: string;
  meterId: number;
  zone: Zone;
  valueMilli: number;
}

export interface Tariff {
  zone: Zone;
  priceE4: number;
  effectiveFrom: string; // YYYY-MM-DD
}

export type PreviousSource = { kind: "reading"; entryId: number; checkedOn: string } | { kind: "initial" };

export interface PreviousValue {
  valueMilli: number;
  source: PreviousSource;
}

/**
 * Rule 1: the latest reading of this meter and zone before `at`;
 * if there is none, the meter's initial value; null when neither exists.
 */
export function previousValue(meter: MeterInfo, zone: Zone, at: Position, history: readonly PastReading[]): PreviousValue | null {
  let best: PastReading | null = null;
  for (const r of history) {
    if (r.meterId !== meter.id || r.zone !== zone) continue;
    if (!isBefore({ checkedOn: r.checkedOn, entryId: r.entryId }, at)) continue;
    if (!best || isBefore({ checkedOn: best.checkedOn, entryId: best.entryId }, { checkedOn: r.checkedOn, entryId: r.entryId })) {
      best = r;
    }
  }
  if (best) return { valueMilli: best.valueMilli, source: { kind: "reading", entryId: best.entryId, checkedOn: best.checkedOn } };
  const initial = meter.initial[zone];
  return initial == null ? null : { valueMilli: initial, source: { kind: "initial" } };
}

/** Rule 2: the tariff for this zone with the latest effective_from on or before `date`. */
export function tariffOn(tariffs: readonly Tariff[], zone: Zone, date: string): Tariff | null {
  let best: Tariff | null = null;
  for (const t of tariffs) {
    if (t.zone !== zone || t.effectiveFrom > date) continue;
    if (!best || t.effectiveFrom > best.effectiveFrom) best = t;
  }
  return best;
}

// ---------------------------------------------------------------- one entry

export interface ReadingInput {
  meterId: number;
  zone: Zone;
  valueMilli: number;
}

export interface CalcInput {
  method: Exclude<CalcMethod, "manual_amount">;
  checkedOn: string;
  /** Set when recalculating a saved entry, so its own readings are not "previous". */
  entryId?: number;
  /** The service's active meters; each needs a reading in every zone of the method. */
  meters: readonly MeterInfo[];
  readings: readonly ReadingInput[];
  history: readonly PastReading[];
  tariffs: readonly Tariff[];
}

export interface CalcLine {
  meterId: number;
  zone: Zone;
  prevMilli: number;
  prevSource: PreviousSource;
  valueMilli: number;
  consumptionMilli: number;
  priceE4: number;
  amountKop: number;
}

/** Why an entry can't be saved. The UI turns the code into a message in the user's language. */
export type CalcIssue =
  | { code: "no_tariff"; zone: Zone }
  | { code: "missing_reading"; meterId: number; zone: Zone }
  | { code: "no_initial_value"; meterId: number; zone: Zone }
  | { code: "negative_consumption"; meterId: number; zone: Zone; prevMilli: number; valueMilli: number }
  | { code: "unexpected_reading"; meterId: number; zone: Zone };

export type CalcResult = { ok: true; lines: CalcLine[]; totalKop: number } | { ok: false; issues: CalcIssue[] };

/**
 * Rules 1–4: for every meter x zone, previous value, tariff in effect on the
 * check date, consumption, a line amount rounded to kopecks; total = sum of lines.
 * Collects every problem instead of stopping at the first, so the form can show them all.
 */
export function calculateEntry(input: CalcInput): CalcResult {
  const zones = ZONES_BY_METHOD[input.method];
  const at: Position = { checkedOn: input.checkedOn, entryId: input.entryId };
  const issues: CalcIssue[] = [];
  const lines: CalcLine[] = [];

  const meterIds = new Set(input.meters.map((m) => m.id));
  for (const r of input.readings) {
    if (!meterIds.has(r.meterId) || !zones.includes(r.zone)) issues.push({ code: "unexpected_reading", meterId: r.meterId, zone: r.zone });
  }

  const prices = new Map<Zone, number>();
  for (const zone of zones) {
    const t = tariffOn(input.tariffs, zone, input.checkedOn);
    if (t) prices.set(zone, t.priceE4);
    else issues.push({ code: "no_tariff", zone });
  }

  for (const meter of input.meters) {
    for (const zone of zones) {
      const reading = input.readings.find((r) => r.meterId === meter.id && r.zone === zone);
      if (!reading) {
        issues.push({ code: "missing_reading", meterId: meter.id, zone });
        continue;
      }
      const prev = previousValue(meter, zone, at, input.history);
      if (!prev) {
        issues.push({ code: "no_initial_value", meterId: meter.id, zone });
        continue;
      }
      const consumptionMilli = reading.valueMilli - prev.valueMilli;
      if (consumptionMilli < 0) {
        issues.push({ code: "negative_consumption", meterId: meter.id, zone, prevMilli: prev.valueMilli, valueMilli: reading.valueMilli });
        continue;
      }
      const priceE4 = prices.get(zone);
      if (priceE4 === undefined) continue; // already reported as no_tariff
      lines.push({
        meterId: meter.id,
        zone,
        prevMilli: prev.valueMilli,
        prevSource: prev.source,
        valueMilli: reading.valueMilli,
        consumptionMilli,
        priceE4,
        amountKop: lineAmountKop(consumptionMilli, priceE4),
      });
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, lines, totalKop: lines.reduce((sum, l) => sum + l.amountKop, 0) };
}

// ---------------------------------------------------------------- edits and deletes

/** A saved reading with its snapshots, as stored in the `readings` table. */
export interface SavedReading {
  readingId: number;
  entryId: number;
  checkedOn: string;
  meterId: number;
  zone: Zone;
  valueMilli: number;
  prevValueMilli: number;
  priceE4: number;
  consumptionMilli: number;
  lineAmountKop: number;
}

export type ChainResult =
  | { ok: true; updated: SavedReading[] }
  | { ok: false; issue: Extract<CalcIssue, { code: "negative_consumption" }>; entryId: number };

/**
 * Rule 6: after an entry is edited or deleted, walk the readings of one meter and
 * zone in order (the chain as it is *after* the change, deleted entries left out)
 * and recompute each previous value. Returns the readings whose previous value
 * changed: in practice the next entry after the edited one. Each keeps its own
 * price snapshot (rule 5). Fails if the change would make a later consumption negative.
 */
export function recalcChain(chain: readonly SavedReading[], initialMilli: number): ChainResult {
  const sorted = [...chain].sort((a, b) =>
    isBefore({ checkedOn: a.checkedOn, entryId: a.entryId }, { checkedOn: b.checkedOn, entryId: b.entryId }) ? -1 : 1,
  );
  const updated: SavedReading[] = [];
  let prev = initialMilli;
  for (const r of sorted) {
    if (r.prevValueMilli !== prev) {
      const consumptionMilli = r.valueMilli - prev;
      if (consumptionMilli < 0) {
        return {
          ok: false,
          entryId: r.entryId,
          issue: { code: "negative_consumption", meterId: r.meterId, zone: r.zone, prevMilli: prev, valueMilli: r.valueMilli },
        };
      }
      updated.push({ ...r, prevValueMilli: prev, consumptionMilli, lineAmountKop: lineAmountKop(consumptionMilli, r.priceE4) });
    }
    prev = r.valueMilli;
  }
  return { ok: true, updated };
}

/** An entry's amount is the sum of its line amounts. */
export function entryTotalKop(lines: readonly { lineAmountKop: number }[]): number {
  return lines.reduce((sum, l) => sum + l.lineAmountKop, 0);
}
