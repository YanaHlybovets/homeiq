// Saving, editing and deleting entries (docs/plan.md, section 5, rules 1–6).
// The arithmetic lives in src/shared/calc.ts; this module loads what it needs
// from D1 and turns the result into one atomic batch of statements.
import {
  calculateEntry,
  recalcChain,
  ZONES_BY_METHOD,
  type CalcLine,
  type MeterInfo,
  type PastReading,
  type SavedReading,
  type Tariff as CalcTariff,
  type Zone,
} from "../shared/calc.ts";
import type { CalcMethod, Entry, Reading, Recalculated, Unit } from "../shared/types.ts";
import { bool, HttpError, notFound } from "./http.ts";

type Row = Record<string, unknown>;

export interface ServiceRow {
  id: number;
  flat_id: number;
  calc_method: CalcMethod;
  unit: Unit | null;
}

export interface MeterRow extends MeterInfo {
  label: string;
}

export interface Context {
  service: ServiceRow;
  meters: MeterRow[];
  tariffs: CalcTariff[];
  /** Every reading of these meters in non-deleted entries. */
  saved: SavedReading[];
}

export async function getServiceRow(db: D1Database, id: number): Promise<ServiceRow> {
  const row = await db.prepare("SELECT id, flat_id, calc_method, unit FROM flat_services WHERE id = ?").bind(id).first<ServiceRow>();
  if (!row) throw notFound();
  return row;
}

/**
 * Loads meters, tariffs and saved readings for a service. A new entry uses the
 * service's active meters; a saved one keeps the meters it was read from
 * (they may have been replaced since).
 */
export async function loadContext(db: D1Database, service: ServiceRow, meterIds: number[] | "active"): Promise<Context> {
  const meterSql =
    meterIds === "active"
      ? "SELECT * FROM meters WHERE flat_service_id = ? AND is_active = 1 ORDER BY id"
      : "SELECT * FROM meters WHERE flat_service_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY id";
  const meterStmt = meterIds === "active" ? db.prepare(meterSql).bind(service.id) : db.prepare(meterSql).bind(service.id, JSON.stringify(meterIds));
  const [meterRows, tariffRows] = await db.batch<Row>([
    meterStmt,
    db.prepare("SELECT zone, price_e4 AS priceE4, effective_from AS effectiveFrom FROM tariffs WHERE flat_service_id = ?").bind(service.id),
  ]);
  const meters: MeterRow[] = meterRows!.results.map((m) => ({
    id: m.id as number,
    label: m.label as string,
    initial: { single: m.initial_single_milli as number | null, day: m.initial_day_milli as number | null, night: m.initial_night_milli as number | null },
  }));
  const { results: saved } = await db
    .prepare(
      `SELECT r.id AS readingId, r.entry_id AS entryId, e.checked_on AS checkedOn, r.meter_id AS meterId, r.zone,
              r.value_milli AS valueMilli, r.prev_value_milli AS prevValueMilli, r.price_e4 AS priceE4,
              r.consumption_milli AS consumptionMilli, r.line_amount_kop AS lineAmountKop
       FROM readings r JOIN entries e ON e.id = r.entry_id
       WHERE e.deleted_at IS NULL AND r.meter_id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(meters.map((m) => m.id)))
    .all<SavedReading>();
  return { service, meters, tariffs: tariffRows!.results as unknown as CalcTariff[], saved };
}

export const historyFor = (ctx: Context, excludeEntryId?: number): PastReading[] =>
  ctx.saved.filter((r) => r.entryId !== excludeEntryId);

export interface ReadingIn {
  meter_id: number;
  zone: Zone;
  value_milli: number;
  source?: "manual" | "photo_ai";
}

export interface Plan {
  lines: CalcLine[];
  totalKop: number;
  /** Other entries' readings whose previous value changed. */
  updates: SavedReading[];
}

/**
 * Calculates an entry at `checkedOn` (rules 1–4) and, for every meter and zone,
 * the knock-on effect on later entries (rule 6). `entryId` is the saved id, or
 * the id the new entry will get. Throws a 400 / 409 the UI can explain.
 */
export function planSave(ctx: Context, entryId: number, checkedOn: string, readings: ReadingIn[]): Plan {
  if (ctx.service.calc_method === "manual_amount") throw new Error("planSave is for metered services");
  const result = calculateEntry({
    method: ctx.service.calc_method,
    checkedOn,
    entryId,
    meters: ctx.meters,
    readings: readings.map((r) => ({ meterId: r.meter_id, zone: r.zone, valueMilli: r.value_milli })),
    history: historyFor(ctx, entryId),
    tariffs: ctx.tariffs,
  });
  if (!result.ok) throw new HttpError(400, "calculation_error", { issues: result.issues });

  const mine: SavedReading[] = result.lines.map((l) => ({
    readingId: -1,
    entryId,
    checkedOn,
    meterId: l.meterId,
    zone: l.zone,
    valueMilli: l.valueMilli,
    prevValueMilli: l.prevMilli,
    priceE4: l.priceE4,
    consumptionMilli: l.consumptionMilli,
    lineAmountKop: l.amountKop,
  }));
  return { lines: result.lines, totalKop: result.totalKop, updates: chainUpdates(ctx, entryId, mine) };
}

/** Rule 6 for a deleted entry: later entries now count from the reading before it. */
export function planDelete(ctx: Context, entryId: number): SavedReading[] {
  return chainUpdates(ctx, entryId, []);
}

function chainUpdates(ctx: Context, entryId: number, mine: SavedReading[]): SavedReading[] {
  const zones = ZONES_BY_METHOD[ctx.service.calc_method];
  const touched = new Set([...ctx.saved.filter((r) => r.entryId === entryId), ...mine].map((r) => `${r.meterId}:${r.zone}`));
  const updates: SavedReading[] = [];
  for (const meter of ctx.meters) {
    for (const zone of zones.length ? zones : (["single", "day", "night"] as Zone[])) {
      if (!touched.has(`${meter.id}:${zone}`)) continue;
      const chain = [...ctx.saved.filter((r) => r.meterId === meter.id && r.zone === zone && r.entryId !== entryId), ...mine.filter((r) => r.meterId === meter.id && r.zone === zone)];
      if (chain.length === 0) continue;
      const start = meter.initial[zone] ?? Math.min(...chain.map((r) => r.prevValueMilli));
      const res = recalcChain(chain, start);
      if (!res.ok) {
        const next = chain.find((r) => r.entryId === res.entryId)!;
        throw new HttpError(409, "next_entry_negative", { entry_id: res.entryId, checked_on: next.checkedOn, meter_id: meter.id, zone });
      }
      updates.push(...res.updated.filter((u) => u.entryId !== entryId));
    }
  }
  return updates;
}

/** Statements that write the updated readings and re-total their entries. */
export function applyUpdates(db: D1Database, updates: SavedReading[], userId: number): D1PreparedStatement[] {
  const stmts = updates.map((u) =>
    db
      .prepare("UPDATE readings SET prev_value_milli = ?, consumption_milli = ?, line_amount_kop = ? WHERE id = ?")
      .bind(u.prevValueMilli, u.consumptionMilli, u.lineAmountKop, u.readingId),
  );
  for (const entryId of new Set(updates.map((u) => u.entryId))) {
    stmts.push(
      db
        .prepare(
          `UPDATE entries SET amount_kop = (SELECT COALESCE(SUM(line_amount_kop), 0) FROM readings WHERE entry_id = ?),
                  updated_at = datetime('now'), updated_by = ? WHERE id = ?`,
        )
        .bind(entryId, userId, entryId),
    );
  }
  return stmts;
}

/** For the "these entries were updated" notice: old and new totals. */
export async function describeUpdates(db: D1Database, ctx: Context, updates: SavedReading[]): Promise<Recalculated[]> {
  const ids = [...new Set(updates.map((u) => u.entryId))];
  if (ids.length === 0) return [];
  const { results } = await db
    .prepare("SELECT id, checked_on, amount_kop FROM entries WHERE id IN (SELECT value FROM json_each(?)) ORDER BY checked_on, id")
    .bind(JSON.stringify(ids))
    .all<{ id: number; checked_on: string; amount_kop: number }>();
  return results.map((e) => {
    const delta = updates
      .filter((u) => u.entryId === e.id)
      .reduce((sum, u) => sum + u.lineAmountKop - ctx.saved.find((s) => s.readingId === u.readingId)!.lineAmountKop, 0);
    return { entry_id: e.id, checked_on: e.checked_on, old_amount_kop: e.amount_kop, new_amount_kop: e.amount_kop + delta };
  });
}

export const insertReadingStmts = (db: D1Database, entryId: number, lines: CalcLine[], readings: ReadingIn[]) =>
  lines.map((l) =>
    db
      .prepare(
        `INSERT INTO readings (entry_id, meter_id, zone, value_milli, prev_value_milli, price_e4, consumption_milli, line_amount_kop, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        entryId,
        l.meterId,
        l.zone,
        l.valueMilli,
        l.prevMilli,
        l.priceE4,
        l.consumptionMilli,
        l.amountKop,
        readings.find((r) => r.meter_id === l.meterId && r.zone === l.zone)?.source ?? "manual",
      ),
  );

// ---------------------------------------------------------------- reading entries back

const ENTRY_SQL = `
  SELECT e.id, e.flat_service_id, s.flat_id, k.name_uk AS service_name_uk, k.name_en AS service_name_en, s.custom_name,
         s.calc_method, s.unit, e.checked_on, e.period, e.amount_kop, e.is_paid, e.paid_on, e.comment
  FROM entries e JOIN flat_services s ON s.id = e.flat_service_id JOIN bill_kinds k ON k.id = s.bill_kind_id
  WHERE e.deleted_at IS NULL`;

export async function listEntries(db: D1Database, f: { flatId?: number; serviceId?: number; year?: string; entryId?: number }): Promise<Entry[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (f.flatId !== undefined) (where.push("s.flat_id = ?"), binds.push(f.flatId));
  if (f.serviceId !== undefined) (where.push("e.flat_service_id = ?"), binds.push(f.serviceId));
  if (f.year !== undefined) (where.push("e.period LIKE ?"), binds.push(`${f.year}-%`));
  if (f.entryId !== undefined) (where.push("e.id = ?"), binds.push(f.entryId));
  const { results } = await db
    .prepare(`${ENTRY_SQL} ${where.map((w) => `AND ${w}`).join(" ")} ORDER BY e.checked_on DESC, e.id DESC`)
    .bind(...binds)
    .all<Row>();
  if (results.length === 0) return [];
  const { results: readings } = await db
    .prepare(
      `SELECT r.id, r.entry_id, r.meter_id, m.label AS meter_label, r.zone, r.value_milli, r.prev_value_milli, r.price_e4,
              r.consumption_milli, r.line_amount_kop, r.source
       FROM readings r JOIN meters m ON m.id = r.meter_id
       WHERE r.entry_id IN (SELECT value FROM json_each(?))
       ORDER BY r.meter_id, CASE r.zone WHEN 'day' THEN 1 WHEN 'night' THEN 2 ELSE 0 END`,
    )
    .bind(JSON.stringify(results.map((r) => r.id)))
    .all<Row>();
  return results.map((e) => ({
    ...(e as unknown as Entry),
    is_paid: bool(e.is_paid),
    readings: readings.filter((r) => r.entry_id === e.id).map(({ entry_id: _, ...r }) => r as unknown as Reading),
  }));
}

export async function getEntry(db: D1Database, id: number): Promise<Entry> {
  const [entry] = await listEntries(db, { entryId: id });
  if (!entry) throw notFound();
  return entry;
}
