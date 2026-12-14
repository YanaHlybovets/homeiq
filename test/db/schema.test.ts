import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const db = env.DB;

describe("database schema", () => {
  it("seeds the seven starting bill kinds with their default methods", async () => {
    const { results } = await db.prepare("SELECT code, default_calc_method, default_unit FROM bill_kinds ORDER BY sort_order").all();
    expect(results).toEqual([
      { code: "cold_water", default_calc_method: "meter_single", default_unit: "m3" },
      { code: "hot_water", default_calc_method: "meter_single", default_unit: "m3" },
      { code: "electricity", default_calc_method: "meter_day_night", default_unit: "kwh" },
      { code: "heating", default_calc_method: "manual_amount", default_unit: null },
      { code: "waste_removal", default_calc_method: "manual_amount", default_unit: null },
      { code: "osbb", default_calc_method: "manual_amount", default_unit: null },
      { code: "internet", default_calc_method: "manual_amount", default_unit: null },
    ]);
  });

  it("stores a flat with one cold-water service and two meters, and fills entries.period", async () => {
    const coldWater = await db.prepare("SELECT id FROM bill_kinds WHERE code = 'cold_water'").first<{ id: number }>();
    const flat = await db.prepare("INSERT INTO flats (name) VALUES ('Квартира A') RETURNING id").first<{ id: number }>();
    const service = await db
      .prepare("INSERT INTO flat_services (flat_id, bill_kind_id, calc_method, unit) VALUES (?, ?, 'meter_single', 'm3') RETURNING id")
      .bind(flat!.id, coldWater!.id)
      .first<{ id: number }>();
    for (const label of ["Кухня", "Ванна"]) {
      await db
        .prepare("INSERT INTO meters (flat_service_id, label, installed_on, initial_single_milli) VALUES (?, ?, '2026-01-01', 0)")
        .bind(service!.id, label)
        .run();
    }
    const meters = await db.prepare("SELECT COUNT(*) AS n FROM meters WHERE flat_service_id = ?").bind(service!.id).first<{ n: number }>();
    expect(meters!.n).toBe(2);

    const entry = await db
      .prepare("INSERT INTO entries (flat_service_id, checked_on, amount_kop) VALUES (?, '2026-12-03', 21000) RETURNING period")
      .bind(service!.id)
      .first<{ period: string }>();
    expect(entry!.period).toBe("2026-12");
  });

  it("rejects bad values: unknown method or zone, negative tariff, malformed date, unknown flat", async () => {
    const kind = await db.prepare("SELECT id FROM bill_kinds LIMIT 1").first<{ id: number }>();
    const flat = await db.prepare("INSERT INTO flats (name) VALUES ('B') RETURNING id").first<{ id: number }>();
    const service = await db
      .prepare("INSERT INTO flat_services (flat_id, bill_kind_id, calc_method) VALUES (?, ?, 'manual_amount') RETURNING id")
      .bind(flat!.id, kind!.id)
      .first<{ id: number }>();
    const bad = [
      db.prepare("INSERT INTO flat_services (flat_id, bill_kind_id, calc_method) VALUES (?, ?, 'magic')").bind(flat!.id, kind!.id),
      db.prepare("INSERT INTO tariffs (flat_service_id, zone, price_e4, effective_from) VALUES (?, 'peak', 1, '2026-01-01')").bind(service!.id),
      db.prepare("INSERT INTO tariffs (flat_service_id, zone, price_e4, effective_from) VALUES (?, 'single', -1, '2026-01-01')").bind(service!.id),
      db.prepare("INSERT INTO entries (flat_service_id, checked_on, amount_kop) VALUES (?, '03.12.2026', 1)").bind(service!.id),
      db.prepare("INSERT INTO flat_services (flat_id, bill_kind_id, calc_method) VALUES (99999, ?, 'manual_amount')").bind(kind!.id),
    ];
    for (const stmt of bad) await expect(stmt.run()).rejects.toThrow();
  });

  it("keeps one tariff per service, zone and date", async () => {
    const kind = await db.prepare("SELECT id FROM bill_kinds LIMIT 1").first<{ id: number }>();
    const flat = await db.prepare("INSERT INTO flats (name) VALUES ('C') RETURNING id").first<{ id: number }>();
    const service = await db
      .prepare("INSERT INTO flat_services (flat_id, bill_kind_id, calc_method) VALUES (?, ?, 'meter_single') RETURNING id")
      .bind(flat!.id, kind!.id)
      .first<{ id: number }>();
    const insert = () =>
      db.prepare("INSERT INTO tariffs (flat_service_id, zone, price_e4, effective_from) VALUES (?, 'single', 300000, '2026-01-01')").bind(service!.id).run();
    await insert();
    await expect(insert()).rejects.toThrow();
  });
});
