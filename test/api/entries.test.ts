import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Entry, EntrySaved, Flat, FlatService, Meter, PreviousValues } from "../../src/shared/types.ts";
import { call, kindId, ok } from "./client.ts";

const milli = (units: number) => Math.round(units * 1000);
const e4 = (uah: number) => Math.round(uah * 10000);

/** A flat with one service, its meters (initial values) and tariffs [zone, price, from]. */
async function setup(code: string, opts: { method?: string; meters?: Record<string, number>[]; tariffs?: [string, number, string][] } = {}) {
  const flat = await ok<Flat>("POST", "/flats", { name: `Flat ${code}` });
  const service = await ok<FlatService>("POST", "/services", { flat_id: flat.id, bill_kind_id: await kindId(code), ...(opts.method ? { calc_method: opts.method } : {}) });
  const meters: Meter[] = [];
  for (const [i, initial] of (opts.meters ?? []).entries()) {
    meters.push(await ok<Meter>("POST", "/meters", { flat_service_id: service.id, label: `M${i + 1}`, installed_on: "2024-01-01", ...initial }));
  }
  for (const [zone, price, from] of opts.tariffs ?? []) {
    await ok("POST", "/tariffs", { flat_service_id: service.id, zone, price_e4: e4(price), effective_from: from });
  }
  return { flat, service, meters };
}

const single = (meterId: number, value: number) => ({ meter_id: meterId, zone: "single", value_milli: milli(value) });

describe("entries: plan examples through the API (section 5)", () => {
  it("cold water: prev 120.500 → 126.000 at 30.00 = 165.00 UAH, with snapshots", async () => {
    const { service, meters } = await setup("cold_water", { meters: [{ initial_single_milli: milli(120.5) }], tariffs: [["single", 30, "2025-01-01"]] });
    const { entry, recalculated } = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-12-03", readings: [single(meters[0]!.id, 126)] });
    expect(entry).toMatchObject({ amount_kop: 16500, period: "2026-12", is_paid: false, paid_on: null });
    expect(entry.readings).toMatchObject([{ prev_value_milli: 120500, value_milli: 126000, consumption_milli: 5500, price_e4: 300000, line_amount_kop: 16500, meter_label: "M1", source: "manual" }]);
    expect(recalculated).toEqual([]);
  });

  it("two cold-water meters (kitchen +3, bathroom +4) at 30.00 = 210.00 UAH in one entry", async () => {
    const { service, meters } = await setup("cold_water", { meters: [{ initial_single_milli: milli(50) }, { initial_single_milli: milli(80) }], tariffs: [["single", 30, "2025-01-01"]] });
    const { entry } = await ok<EntrySaved>("POST", "/entries", {
      flat_service_id: service.id,
      checked_on: "2026-12-03",
      readings: [single(meters[0]!.id, 53), single(meters[1]!.id, 84)],
    });
    expect(entry.amount_kop).toBe(21000);
    expect(entry.readings.map((r) => r.line_amount_kop)).toEqual([9000, 12000]);
  });

  it("electricity day/night = 777.60 UAH; single-rate in another flat = 432.00 UAH", async () => {
    const dn = await setup("electricity", { meters: [{ initial_day_milli: milli(1000), initial_night_milli: milli(500) }], tariffs: [["day", 4.32, "2025-01-01"], ["night", 2.16, "2025-01-01"]] });
    const r1 = await ok<EntrySaved>("POST", "/entries", {
      flat_service_id: dn.service.id,
      checked_on: "2026-12-03",
      readings: [
        { meter_id: dn.meters[0]!.id, zone: "day", value_milli: milli(1150) },
        { meter_id: dn.meters[0]!.id, zone: "night", value_milli: milli(560) },
      ],
    });
    expect(r1.entry.amount_kop).toBe(77760);

    const sr = await setup("electricity", { method: "meter_single", meters: [{ initial_single_milli: milli(2000) }], tariffs: [["single", 4.32, "2025-01-01"]] });
    const r2 = await ok<EntrySaved>("POST", "/entries", { flat_service_id: sr.service.id, checked_on: "2026-12-03", readings: [single(sr.meters[0]!.id, 2100)] });
    expect(r2.entry.amount_kop).toBe(43200);
  });

  it("uses the tariff in effect on the check date", async () => {
    const { service, meters } = await setup("cold_water", { meters: [{ initial_single_milli: 0 }], tariffs: [["single", 25, "2025-01-01"], ["single", 30, "2026-03-01"]] });
    const feb = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-02-28", readings: [single(meters[0]!.id, 10)] });
    const mar = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-03-01", readings: [single(meters[0]!.id, 20)] });
    expect([feb.entry.amount_kop, mar.entry.amount_kop]).toEqual([25000, 30000]);
  });

  it("refuses negative consumption and a missing tariff, with codes the form can explain", async () => {
    const { service, meters } = await setup("cold_water", { meters: [{ initial_single_milli: milli(120.5) }], tariffs: [["single", 30, "2026-06-01"]] });
    const negative = await call("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-12-03", readings: [single(meters[0]!.id, 119)] });
    expect(negative).toEqual({
      status: 400,
      body: { error: "calculation_error", issues: [{ code: "negative_consumption", meterId: meters[0]!.id, zone: "single", prevMilli: 120500, valueMilli: 119000 }] },
    });
    const noTariff = await call("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-01-01", readings: [single(meters[0]!.id, 125)] });
    expect(noTariff.body.issues).toEqual([{ code: "no_tariff", zone: "single" }]);
    expect((await ok<Entry[]>("GET", `/entries?service_id=${service.id}`, undefined, 200))).toHaveLength(0);
  });

  it("rounds 0.333 m³ × 30.17 to 10.05 UAH", async () => {
    const { service, meters } = await setup("cold_water", { meters: [{ initial_single_milli: milli(10) }], tariffs: [["single", 30.17, "2025-01-01"]] });
    const { entry } = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-12-03", readings: [{ meter_id: meters[0]!.id, zone: "single", value_milli: 10333 }] });
    expect(entry.amount_kop).toBe(1005);
  });
});

describe("entries: editing, inserting and deleting recalculate the next entry", () => {
  async function threeMonths() {
    const s = await setup("cold_water", { meters: [{ initial_single_milli: milli(100) }], tariffs: [["single", 25, "2025-01-01"], ["single", 30, "2026-03-01"]] });
    const m = s.meters[0]!.id;
    const jan = (await ok<EntrySaved>("POST", "/entries", { flat_service_id: s.service.id, checked_on: "2026-01-10", readings: [single(m, 110)] })).entry;
    const feb = (await ok<EntrySaved>("POST", "/entries", { flat_service_id: s.service.id, checked_on: "2026-02-10", readings: [single(m, 120)] })).entry;
    const mar = (await ok<EntrySaved>("POST", "/entries", { flat_service_id: s.service.id, checked_on: "2026-03-10", readings: [single(m, 130)] })).entry;
    expect([jan.amount_kop, feb.amount_kop, mar.amount_kop]).toEqual([25000, 25000, 30000]);
    return { ...s, m, jan, feb, mar };
  }

  it("editing a middle entry recalculates the next one (with its own tariff snapshot) and reports it", async () => {
    const { m, feb, mar } = await threeMonths();
    const res = await ok<EntrySaved>("PATCH", `/entries/${feb.id}`, { readings: [single(m, 118)] }, 200);
    expect(res.entry.amount_kop).toBe(20000); // 8 × 25
    expect(res.recalculated).toEqual([{ entry_id: mar.id, checked_on: "2026-03-10", old_amount_kop: 30000, new_amount_kop: 36000 }]); // 12 × 30
    const after = await ok<Entry>("GET", `/entries/${mar.id}`, undefined, 200);
    expect(after).toMatchObject({ amount_kop: 36000, readings: [{ prev_value_milli: 118000, consumption_milli: 12000, price_e4: 300000 }] });
  });

  it("a tariff change later never changes saved entries", async () => {
    const { service, jan } = await threeMonths();
    await ok("POST", "/tariffs", { flat_service_id: service.id, zone: "single", price_e4: e4(99), effective_from: "2026-01-01" });
    expect((await ok<Entry>("GET", `/entries/${jan.id}`, undefined, 200)).amount_kop).toBe(25000);
  });

  it("adding an entry between two others recalculates the later one", async () => {
    const { service, m, feb, mar } = await threeMonths();
    const res = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-03-01", readings: [single(m, 125)] });
    expect(res.entry.amount_kop).toBe(15000); // 120 → 125 at the new 30.00
    expect(res.recalculated).toEqual([{ entry_id: mar.id, checked_on: "2026-03-10", old_amount_kop: 30000, new_amount_kop: 15000 }]);
    expect(feb.amount_kop).toBe(25000);
  });

  it("changing only the date: refused if it puts readings out of order, fine if the order stays", async () => {
    const { m, jan, feb, mar } = await threeMonths();
    // Move January's reading (110) after February's (120): impossible, January would be lower than February.
    const blocked = await call("PATCH", `/entries/${jan.id}`, { checked_on: "2026-02-20" });
    expect(blocked.body).toMatchObject({ error: "calculation_error", issues: [{ code: "negative_consumption" }] });
    // Change February's date only: same order, nothing else changes.
    expect((await ok<EntrySaved>("PATCH", `/entries/${feb.id}`, { checked_on: "2026-02-15" }, 200)).recalculated).toEqual([]);

    expect(mar.amount_kop).toBe(30000);
  });

  it("blocks an edit that would make the next entry negative", async () => {
    const { m, feb, mar } = await threeMonths();
    const res = await call("PATCH", `/entries/${feb.id}`, { readings: [single(m, 135)] });
    expect(res).toEqual({ status: 409, body: { error: "next_entry_negative", entry_id: mar.id, checked_on: "2026-03-10", meter_id: m, zone: "single" } });
    expect((await ok<Entry>("GET", `/entries/${feb.id}`, undefined, 200)).amount_kop).toBe(25000); // nothing changed
  });

  it("deleting an entry makes the next one count from the entry before it; deleted entries are hidden", async () => {
    const { flat, feb, mar } = await threeMonths();
    const res = await ok<{ recalculated: unknown[] }>("DELETE", `/entries/${feb.id}`, undefined, 200);
    expect(res.recalculated).toEqual([{ entry_id: mar.id, checked_on: "2026-03-10", old_amount_kop: 30000, new_amount_kop: 60000 }]);
    const list = await ok<Entry[]>("GET", `/entries?flat_id=${flat.id}`, undefined, 200);
    expect(list.map((e) => e.checked_on)).toEqual(["2026-03-10", "2026-01-10"]);
    expect((await call("GET", `/entries/${feb.id}`)).status).toBe(404);
    const row = await env.DB.prepare("SELECT deleted_at FROM entries WHERE id = ?").bind(feb.id).first<{ deleted_at: string }>();
    expect(row!.deleted_at).toBeTruthy(); // soft delete
  });

  it("each meter of a two-meter service keeps its own chain", async () => {
    const s = await setup("cold_water", { meters: [{ initial_single_milli: 0 }, { initial_single_milli: 0 }], tariffs: [["single", 10, "2025-01-01"]] });
    const [k, b] = [s.meters[0]!.id, s.meters[1]!.id];
    const one = (await ok<EntrySaved>("POST", "/entries", { flat_service_id: s.service.id, checked_on: "2026-01-01", readings: [single(k, 1), single(b, 2)] })).entry;
    const two = (await ok<EntrySaved>("POST", "/entries", { flat_service_id: s.service.id, checked_on: "2026-02-01", readings: [single(k, 3), single(b, 5)] })).entry;
    expect(two.amount_kop).toBe(5000); // (2 + 3) × 10
    const res = await ok<EntrySaved>("PATCH", `/entries/${one.id}`, { readings: [single(k, 2), single(b, 2)] }, 200);
    expect(res.recalculated).toEqual([{ entry_id: two.id, checked_on: "2026-02-01", old_amount_kop: 5000, new_amount_kop: 4000 }]);
  });
});

describe("entries: manual amounts, payment, comments, previous values, preview", () => {
  it("saves a manual amount typed from the bill and refuses readings for it", async () => {
    const { service } = await setup("heating");
    const { entry } = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-12-03", amount_kop: 123456, comment: "Рахунок за листопад" });
    expect(entry).toMatchObject({ amount_kop: 123456, comment: "Рахунок за листопад", readings: [] });
    expect((await call("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-12-03" })).body.issues).toEqual([{ path: "amount_kop", code: "required" }]);
    const edited = await ok<EntrySaved>("PATCH", `/entries/${entry.id}`, { amount_kop: 120000 }, 200);
    expect(edited.entry.amount_kop).toBe(120000);
  });

  it("marks paid (today by default, editable) and unpaid (date cleared)", async () => {
    const { service } = await setup("osbb");
    const { entry } = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-12-03", amount_kop: 50000 });
    const paid = await ok<Entry>("PATCH", `/entries/${entry.id}/paid`, { is_paid: true }, 200);
    expect(paid.is_paid).toBe(true);
    expect(paid.paid_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await ok<Entry>("PATCH", `/entries/${entry.id}/paid`, { is_paid: true, paid_on: "2026-12-05" }, 200)).toMatchObject({ paid_on: "2026-12-05" });
    expect(await ok<Entry>("PATCH", `/entries/${entry.id}/paid`, { is_paid: false }, 200)).toMatchObject({ is_paid: false, paid_on: null });
    const created = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-12-04", amount_kop: 1, is_paid: true, paid_on: "2026-12-04" });
    expect(created.entry).toMatchObject({ is_paid: true, paid_on: "2026-12-04" });
  });

  it("previous values: per meter and zone, with the date, and the price on the date", async () => {
    const { service, meters } = await setup("electricity", { meters: [{ initial_day_milli: milli(1000), initial_night_milli: milli(500) }], tariffs: [["day", 4.32, "2025-01-01"]] });
    const first = await ok<PreviousValues>("GET", `/services/${service.id}/previous?date=2026-01-15`, undefined, 200);
    expect(first.meters).toEqual([
      { id: meters[0]!.id, label: "M1", zones: [{ zone: "day", prev_milli: 1000000, prev_date: null }, { zone: "night", prev_milli: 500000, prev_date: null }] },
    ]);
    expect(first.prices).toEqual({ day: 43200, night: null });

    await ok("POST", "/tariffs", { flat_service_id: service.id, zone: "night", price_e4: e4(2.16), effective_from: "2025-01-01" });
    const saved = await ok<EntrySaved>("POST", "/entries", {
      flat_service_id: service.id,
      checked_on: "2026-01-15",
      readings: [
        { meter_id: meters[0]!.id, zone: "day", value_milli: milli(1150) },
        { meter_id: meters[0]!.id, zone: "night", value_milli: milli(560) },
      ],
    });
    const next = await ok<PreviousValues>("GET", `/services/${service.id}/previous?date=2026-02-15`, undefined, 200);
    expect(next.meters[0]!.zones).toEqual([{ zone: "day", prev_milli: 1150000, prev_date: "2026-01-15" }, { zone: "night", prev_milli: 560000, prev_date: "2026-01-15" }]);
    // Editing that same entry: its own reading isn't "previous".
    const editing = await ok<PreviousValues>("GET", `/services/${service.id}/previous?date=2026-01-15&entry_id=${saved.entry.id}`, undefined, 200);
    expect(editing.meters[0]!.zones[0]).toEqual({ zone: "day", prev_milli: 1000000, prev_date: null });
  });

  it("preview calculates without saving", async () => {
    const { service, meters } = await setup("cold_water", { meters: [{ initial_single_milli: milli(120.5) }], tariffs: [["single", 30, "2025-01-01"]] });
    const res = await ok("POST", "/entries/preview", { flat_service_id: service.id, checked_on: "2026-12-03", readings: [single(meters[0]!.id, 126)] }, 200);
    expect(res).toMatchObject({ ok: true, totalKop: 16500 });
    expect(await ok<Entry[]>("GET", `/entries?service_id=${service.id}`, undefined, 200)).toEqual([]);
  });

  it("after a meter replacement, new entries read the new meter from its own starting value", async () => {
    const { service, meters } = await setup("cold_water", { meters: [{ initial_single_milli: milli(500) }], tariffs: [["single", 30, "2025-01-01"]] });
    await ok("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-01-01", readings: [single(meters[0]!.id, 510)] });
    const { new: fresh } = await ok<{ new: Meter }>("POST", `/meters/${meters[0]!.id}/replace`, { label: "Новий", installed_on: "2026-01-15", initial_single_milli: 0 });
    const old = await call("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-02-01", readings: [single(meters[0]!.id, 520)] });
    expect(old.body.issues).toEqual(expect.arrayContaining([{ code: "unexpected_reading", meterId: meters[0]!.id, zone: "single" }]));
    const { entry } = await ok<EntrySaved>("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-02-01", readings: [single(fresh.id, 2)] });
    expect(entry.amount_kop).toBe(6000);
  });

  it("filters the list by year and bill", async () => {
    const { flat, service } = await setup("internet");
    await ok("POST", "/entries", { flat_service_id: service.id, checked_on: "2025-12-31", amount_kop: 100 });
    await ok("POST", "/entries", { flat_service_id: service.id, checked_on: "2026-01-01", amount_kop: 200 });
    expect((await ok<Entry[]>("GET", `/entries?flat_id=${flat.id}&year=2026`, undefined, 200)).map((e) => e.amount_kop)).toEqual([200]);
    expect((await ok<Entry[]>("GET", `/entries?flat_id=${flat.id}`, undefined, 200)).map((e) => e.period)).toEqual(["2026-01", "2025-12"]);
  });
});
