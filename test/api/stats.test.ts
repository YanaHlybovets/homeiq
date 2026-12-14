// Phase 4 acceptance: statistics match a manual SQL check on two years of sample data.
// The "manual" queries below are written independently of the endpoint: they filter
// by checked_on date ranges (not the generated `period` column) and use no shared code.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { seedSample } from "../../scripts/sample-data.ts";
import type { FlatStats, OverviewStats } from "../../src/shared/types.ts";
import { call, ok } from "./client.ts";

const db = env.DB;
let ids: { flatA: number; flatB: number; archived: number };

beforeAll(async () => {
  ids = await seedSample(async (method, path, body) => {
    const res = await call(method, path, body);
    if (res.status >= 300) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  });
}, 60_000);

/** Sum of amounts of live entries of live flats in [from, to), optionally for one flat / bill kind / unpaid. */
async function manualSum(from: string, to: string, where = "", ...binds: unknown[]): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(e.amount_kop), 0) AS n
       FROM entries e, flat_services s, flats f
       WHERE e.flat_service_id = s.id AND s.flat_id = f.id
         AND e.deleted_at IS NULL AND f.archived = 0
         AND e.checked_on >= ? AND e.checked_on < ? ${where}`,
    )
    .bind(from, to, ...binds)
    .first<{ n: number }>();
  return row!.n;
}
const monthRange = (y: number, m: number): [string, string] => [
  `${y}-${String(m).padStart(2, "0")}-01`,
  m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`,
];

describe("sample data sanity", () => {
  it("has two years of entries, an archived flat, a deleted entry and a month with two cold-water checks", async () => {
    const r = await db
      .prepare("SELECT MIN(checked_on) AS a, MAX(checked_on) AS b, COUNT(*) AS n, SUM(deleted_at IS NOT NULL) AS deleted FROM entries")
      .first<{ a: string; b: string; n: number; deleted: number }>();
    expect(r).toMatchObject({ a: "2025-01-01", b: "2026-12-20", deleted: 1 });
    expect(r!.n).toBe(24 * 6 + 1);
  });
});

describe("GET /api/stats/overview matches manual SQL", () => {
  for (const [year, month] of [
    [2026, 6],
    [2026, 3],
    [2025, 1],
    [2026, 12],
  ] as const) {
    it(`${year}-${String(month).padStart(2, "0")}`, async () => {
      const s = await ok<OverviewStats>("GET", `/stats/overview?year=${year}&month=${month}`, undefined, 200);
      expect(s.period).toBe(`${year}-${String(month).padStart(2, "0")}`);
      expect(s.month_total_kop).toBe(await manualSum(...monthRange(year, month)));
      expect(s.year_total_kop).toBe(await manualSum(`${year}-01-01`, `${year + 1}-01-01`));

      // Per flat: month totals and paid / unpaid counts. The archived flat is not listed.
      expect(s.flats.map((f) => f.flat_id)).toEqual([ids.flatA, ids.flatB]);
      for (const f of s.flats) {
        expect(f.month_total_kop).toBe(await manualSum(...monthRange(year, month), "AND f.id = ?", f.flat_id));
        const counts = await db
          .prepare(
            `SELECT SUM(e.is_paid) AS paid, SUM(1 - e.is_paid) AS unpaid FROM entries e, flat_services s
             WHERE e.flat_service_id = s.id AND s.flat_id = ? AND e.deleted_at IS NULL AND e.checked_on >= ? AND e.checked_on < ?`,
          )
          .bind(f.flat_id, ...monthRange(year, month))
          .first<{ paid: number | null; unpaid: number | null }>();
        expect([f.paid_count, f.unpaid_count]).toEqual([counts!.paid ?? 0, counts!.unpaid ?? 0]);
      }

      // Last 12 months, per flat.
      expect(s.last12).toHaveLength(12);
      expect(s.last12.at(-1)!.period).toBe(s.period);
      for (const p of s.last12) {
        const [y, m] = p.period.split("-").map(Number) as [number, number];
        for (const flatId of [ids.flatA, ids.flatB]) {
          expect(p.by_flat[String(flatId)] ?? 0).toBe(await manualSum(...monthRange(y, m), "AND f.id = ?", flatId));
        }
        expect(p.by_flat[String(ids.archived)]).toBeUndefined();
      }

      // Year over year, by month.
      for (const row of s.yoy) {
        expect(row.this_year_kop).toBe(await manualSum(...monthRange(year, row.month)));
        expect(row.last_year_kop).toBe(await manualSum(...monthRange(year - 1, row.month)));
      }

      // By bill kind, for the year; adds up to the year total.
      for (const k of s.by_kind) {
        expect(k.total_kop).toBe(await manualSum(`${year}-01-01`, `${year + 1}-01-01`, "AND s.bill_kind_id = ?", k.bill_kind_id));
      }
      expect(s.by_kind.reduce((a, k) => a + k.total_kop, 0)).toBe(s.year_total_kop);
    });
  }

  it("lists every unpaid entry of live flats, oldest first, with the right total", async () => {
    const s = await ok<OverviewStats>("GET", "/stats/overview?year=2026&month=12", undefined, 200);
    const { results } = await db
      .prepare(
        `SELECT e.id, e.amount_kop FROM entries e, flat_services s, flats f
         WHERE e.flat_service_id = s.id AND s.flat_id = f.id AND e.deleted_at IS NULL AND f.archived = 0 AND e.is_paid = 0
         ORDER BY e.checked_on, e.id`,
      )
      .all<{ id: number; amount_kop: number }>();
    expect(s.unpaid.entries.map((e) => e.id)).toEqual(results.map((r) => r.id));
    expect(s.unpaid.count).toBe(results.length);
    expect(s.unpaid.total_kop).toBe(results.reduce((a, r) => a + r.amount_kop, 0));
    expect(s.unpaid.entries.every((e) => e.flat_id !== ids.archived)).toBe(true);
  });

  it("marking an entry paid moves it out of the unpaid list", async () => {
    const before = await ok<OverviewStats>("GET", "/stats/overview?year=2026&month=12", undefined, 200);
    const first = before.unpaid.entries[0]!;
    await ok("PATCH", `/entries/${first.id}/paid`, { is_paid: true }, 200);
    const after = await ok<OverviewStats>("GET", "/stats/overview?year=2026&month=12", undefined, 200);
    expect(after.unpaid.count).toBe(before.unpaid.count - 1);
    expect(after.unpaid.total_kop).toBe(before.unpaid.total_kop - first.amount_kop);
    await ok("PATCH", `/entries/${first.id}/paid`, { is_paid: false }, 200);
  });

  it("rejects a bad year or month", async () => {
    expect((await call("GET", "/stats/overview?year=26")).status).toBe(400);
    expect((await call("GET", "/stats/overview?year=2026&month=13")).status).toBe(400);
  });
});

describe("GET /api/stats/flat/:id matches manual SQL", () => {
  for (const year of [2025, 2026]) {
    it(`flat A, ${year}: monthly totals, totals per bill, consumption per metered bill`, async () => {
      const s = await ok<FlatStats>("GET", `/stats/flat/${ids.flatA}?year=${year}`, undefined, 200);
      for (const row of s.monthly) {
        expect(row.this_year_kop).toBe(await manualSum(...monthRange(year, row.month), "AND f.id = ?", ids.flatA));
        expect(row.last_year_kop).toBe(await manualSum(...monthRange(year - 1, row.month), "AND f.id = ?", ids.flatA));
      }
      for (const b of s.by_service) {
        expect(b.this_year_kop).toBe(await manualSum(`${year}-01-01`, `${year + 1}-01-01`, "AND s.id = ?", b.flat_service_id));
        expect(b.last_year_kop).toBe(await manualSum(`${year - 1}-01-01`, `${year}-01-01`, "AND s.id = ?", b.flat_service_id));
      }
      expect(s.consumption.map((c) => c.unit)).toEqual(["m3", "kwh"]); // ОСББ is a manual amount: no consumption chart
      for (const c of s.consumption) {
        for (const row of c.months) {
          for (const [y, got] of [
            [year, row.this_year_milli],
            [year - 1, row.last_year_milli],
          ] as const) {
            const manual = await db
              .prepare(
                `SELECT COALESCE(SUM(r.consumption_milli), 0) AS n FROM readings r, entries e
                 WHERE r.entry_id = e.id AND e.flat_service_id = ? AND e.deleted_at IS NULL AND e.checked_on >= ? AND e.checked_on < ?`,
              )
              .bind(c.flat_service_id, ...monthRange(y, row.month))
              .first<{ n: number }>();
            expect(got).toBe(manual!.n);
          }
        }
      }
    });
  }

  it("cold water in March 2026 adds up both checks of that month and both meters", async () => {
    const s = await ok<FlatStats>("GET", `/stats/flat/${ids.flatA}?year=2026`, undefined, 200);
    const cold = s.consumption.find((c) => c.unit === "m3")!;
    const { results } = await db
      .prepare(
        `SELECT e.id, r.consumption_milli FROM readings r JOIN entries e ON e.id = r.entry_id
         WHERE e.flat_service_id = ? AND e.checked_on BETWEEN '2026-03-01' AND '2026-03-31'`,
      )
      .bind(cold.flat_service_id)
      .all<{ id: number; consumption_milli: number }>();
    expect(new Set(results.map((r) => r.id)).size).toBe(2); // two entries
    expect(results).toHaveLength(4); // × two meters
    expect(cold.months[2]!.this_year_milli).toBe(results.reduce((a, r) => a + r.consumption_milli, 0));
  });

  it("flat B, 2026: the deleted May internet entry doesn't count", async () => {
    const s = await ok<FlatStats>("GET", `/stats/flat/${ids.flatB}?year=2026`, undefined, 200);
    for (const row of s.monthly) {
      expect(row.this_year_kop).toBe(await manualSum(...monthRange(2026, row.month), "AND f.id = ?", ids.flatB));
    }
    const internet = s.by_service.find((b) => b.custom_name === "Інтернет (Воля)")!;
    expect(internet.this_year_kop).toBe(11 * 25_000); // 12 months minus the deleted one
    expect(internet.last_year_kop).toBe(12 * 25_000);
    expect(s.consumption.map((c) => c.custom_name)).toEqual(["Світло"]);
  });

  it("answers 404 for an unknown flat", async () => {
    expect((await call("GET", "/stats/flat/999999")).status).toBe(404);
  });
});
