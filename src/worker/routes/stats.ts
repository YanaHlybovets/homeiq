// Statistics: plain SQL aggregations over non-deleted entries of non-archived
// flats, grouped by `period` (the month of the check date), flat and bill kind.
import { Hono } from "hono";
import type { FlatStats, OverviewStats, UnpaidEntry } from "../../shared/types.ts";
import { todayInKyiv } from "../../shared/money.ts";
import type { AppEnv } from "../auth.ts";
import { HttpError, idParam } from "../http.ts";
import { getFlat } from "../repo.ts";

const LIVE = "e.deleted_at IS NULL AND f.archived = 0";
const FROM = "FROM entries e JOIN flat_services s ON s.id = e.flat_service_id JOIN flats f ON f.id = s.flat_id";

function yearParam(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (!/^\d{4}$/.test(raw)) throw new HttpError(400, "validation_error", { issues: [{ path: "year", code: "invalid" }] });
  return Number(raw);
}

/** "2026-03" minus n months. */
function shiftPeriod(period: string, minus: number): string {
  const [y, m] = period.split("-").map(Number);
  const idx = y! * 12 + (m! - 1) - minus;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

const months = () => Array.from({ length: 12 }, (_, i) => i + 1);
type Row = Record<string, unknown>;

export const stats = new Hono<AppEnv>()
  .get("/overview", async (c) => {
    const today = todayInKyiv();
    const year = yearParam(c.req.query("year"), Number(today.slice(0, 4)));
    const monthRaw = c.req.query("month") ?? (year === Number(today.slice(0, 4)) ? today.slice(5, 7) : "12");
    if (!/^(0?[1-9]|1[0-2])$/.test(monthRaw)) throw new HttpError(400, "validation_error", { issues: [{ path: "month", code: "invalid" }] });
    const period = `${year}-${monthRaw.padStart(2, "0")}`;
    const first12 = shiftPeriod(period, 11);
    const db = c.env.DB;

    const [totals, unpaid, flats, last12, yoy, byKind] = await db.batch<Row>([
      db.prepare(
        `SELECT COALESCE(SUM(CASE WHEN e.period = ? THEN e.amount_kop END), 0) AS month_total,
                COALESCE(SUM(CASE WHEN e.period LIKE ? THEN e.amount_kop END), 0) AS year_total
         ${FROM} WHERE ${LIVE}`,
      ).bind(period, `${year}-%`),
      db.prepare(
        `SELECT e.id, f.id AS flat_id, f.name AS flat_name, e.flat_service_id, k.name_uk AS service_name_uk, k.name_en AS service_name_en,
                s.custom_name, e.checked_on, e.amount_kop
         ${FROM} JOIN bill_kinds k ON k.id = s.bill_kind_id
         WHERE ${LIVE} AND e.is_paid = 0 ORDER BY e.checked_on, e.id`,
      ),
      db.prepare(
        `SELECT f.id AS flat_id, f.name,
                COALESCE(SUM(e.amount_kop), 0) AS month_total_kop,
                COUNT(CASE WHEN e.is_paid = 1 THEN 1 END) AS paid_count,
                COUNT(CASE WHEN e.is_paid = 0 THEN 1 END) AS unpaid_count
         FROM flats f
         LEFT JOIN flat_services s ON s.flat_id = f.id
         LEFT JOIN entries e ON e.flat_service_id = s.id AND e.deleted_at IS NULL AND e.period = ?
         WHERE f.archived = 0 GROUP BY f.id ORDER BY f.sort_order, f.id`,
      ).bind(period),
      db.prepare(`SELECT e.period, f.id AS flat_id, SUM(e.amount_kop) AS total ${FROM} WHERE ${LIVE} AND e.period BETWEEN ? AND ? GROUP BY e.period, f.id`).bind(first12, period),
      db.prepare(
        `SELECT CAST(substr(e.period, 6, 2) AS INTEGER) AS month, substr(e.period, 1, 4) AS y, SUM(e.amount_kop) AS total
         ${FROM} WHERE ${LIVE} AND (e.period LIKE ? OR e.period LIKE ?) GROUP BY e.period`,
      ).bind(`${year}-%`, `${year - 1}-%`),
      db.prepare(
        `SELECT k.id AS bill_kind_id, k.name_uk, k.name_en, SUM(e.amount_kop) AS total_kop
         ${FROM} JOIN bill_kinds k ON k.id = s.bill_kind_id
         WHERE ${LIVE} AND e.period LIKE ? GROUP BY k.id ORDER BY total_kop DESC, k.sort_order`,
      ).bind(`${year}-%`),
    ]);

    const t = totals!.results[0]!;
    const unpaidEntries = unpaid!.results as unknown as UnpaidEntry[];
    const result: OverviewStats = {
      period,
      month_total_kop: t.month_total as number,
      year_total_kop: t.year_total as number,
      unpaid: { total_kop: unpaidEntries.reduce((s, e) => s + e.amount_kop, 0), count: unpaidEntries.length, entries: unpaidEntries },
      flats: flats!.results as unknown as OverviewStats["flats"],
      last12: Array.from({ length: 12 }, (_, i) => {
        const p = shiftPeriod(period, 11 - i);
        return { period: p, by_flat: Object.fromEntries(last12!.results.filter((r) => r.period === p).map((r) => [String(r.flat_id), r.total as number])) };
      }),
      yoy: months().map((m) => ({
        month: m,
        this_year_kop: (yoy!.results.find((r) => r.month === m && r.y === String(year))?.total as number) ?? 0,
        last_year_kop: (yoy!.results.find((r) => r.month === m && r.y === String(year - 1))?.total as number) ?? 0,
      })),
      by_kind: byKind!.results as unknown as OverviewStats["by_kind"],
    };
    return c.json(result);
  })

  .get("/flat/:id", async (c) => {
    const id = idParam(c);
    const db = c.env.DB;
    await getFlat(db, id);
    const year = yearParam(c.req.query("year"), Number(todayInKyiv().slice(0, 4)));
    const years = [`${year}-%`, `${year - 1}-%`];
    const flatLive = "e.deleted_at IS NULL AND s.flat_id = ?";

    const [monthly, byService, consumption] = await db.batch<Row>([
      db.prepare(
        `SELECT CAST(substr(e.period, 6, 2) AS INTEGER) AS month, substr(e.period, 1, 4) AS y, SUM(e.amount_kop) AS total
         FROM entries e JOIN flat_services s ON s.id = e.flat_service_id
         WHERE ${flatLive} AND (e.period LIKE ? OR e.period LIKE ?) GROUP BY e.period`,
      ).bind(id, ...years),
      db.prepare(
        `SELECT s.id AS flat_service_id, k.name_uk, k.name_en, s.custom_name,
                COALESCE(SUM(CASE WHEN e.period LIKE ? THEN e.amount_kop END), 0) AS this_year_kop,
                COALESCE(SUM(CASE WHEN e.period LIKE ? THEN e.amount_kop END), 0) AS last_year_kop
         FROM flat_services s JOIN bill_kinds k ON k.id = s.bill_kind_id
         LEFT JOIN entries e ON e.flat_service_id = s.id AND e.deleted_at IS NULL
         WHERE s.flat_id = ? GROUP BY s.id ORDER BY s.sort_order, s.id`,
      ).bind(...years, id),
      db.prepare(
        `SELECT e.flat_service_id, CAST(substr(e.period, 6, 2) AS INTEGER) AS month, substr(e.period, 1, 4) AS y, SUM(r.consumption_milli) AS total
         FROM entries e JOIN flat_services s ON s.id = e.flat_service_id JOIN readings r ON r.entry_id = e.id
         WHERE ${flatLive} AND (e.period LIKE ? OR e.period LIKE ?) GROUP BY e.flat_service_id, e.period`,
      ).bind(id, ...years),
    ]);

    const { results: metered } = await db
      .prepare(
        `SELECT s.id AS flat_service_id, k.name_uk, k.name_en, s.custom_name, s.unit
         FROM flat_services s JOIN bill_kinds k ON k.id = s.bill_kind_id
         WHERE s.flat_id = ? AND s.calc_method != 'manual_amount' ORDER BY s.sort_order, s.id`,
      )
      .bind(id)
      .all<Row>();

    const pick = (rows: Row[], m: number, y: number, extra: (r: Row) => boolean = () => true) =>
      (rows.find((r) => r.month === m && r.y === String(y) && extra(r))?.total as number) ?? 0;
    const result: FlatStats = {
      flat_id: id,
      year,
      monthly: months().map((m) => ({ month: m, this_year_kop: pick(monthly!.results, m, year), last_year_kop: pick(monthly!.results, m, year - 1) })),
      by_service: byService!.results as unknown as FlatStats["by_service"],
      consumption: metered.map((s) => ({
        ...(s as unknown as Omit<FlatStats["consumption"][number], "months">),
        months: months().map((m) => {
          const same = (r: Row) => r.flat_service_id === s.flat_service_id;
          return { month: m, this_year_milli: pick(consumption!.results, m, year, same), last_year_milli: pick(consumption!.results, m, year - 1, same) };
        }),
      })),
    };
    return c.json(result);
  });
