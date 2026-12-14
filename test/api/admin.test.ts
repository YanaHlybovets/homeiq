import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { BillKind, Flat, FlatService, Meter, Tariff } from "../../src/shared/types.ts";
import { call, kindId, ok } from "./client.ts";

const milli = (units: number) => Math.round(units * 1000);
const e4 = (uah: number) => Math.round(uah * 10000);

describe("Phase 2 acceptance: setting up two flats", () => {
  it("flat A: cold water (2 meters) + hot water, day/night electricity, heating, ОСББ; flat B: single-rate electricity and internet with its own names and tariffs", async () => {
    // Flat A
    const a = await ok<Flat>("POST", "/flats", { name: "Квартира A", address: "вул. Прикладна, 1" });
    const cold = await ok<FlatService>("POST", "/services", { flat_id: a.id, bill_kind_id: await kindId("cold_water") });
    const hot = await ok<FlatService>("POST", "/services", { flat_id: a.id, bill_kind_id: await kindId("hot_water") });
    const elA = await ok<FlatService>("POST", "/services", { flat_id: a.id, bill_kind_id: await kindId("electricity") });
    const heat = await ok<FlatService>("POST", "/services", { flat_id: a.id, bill_kind_id: await kindId("heating") });
    const osbb = await ok<FlatService>("POST", "/services", { flat_id: a.id, bill_kind_id: await kindId("osbb") });

    expect([cold, hot, elA, heat, osbb].map((s) => [s.bill_kind_code, s.calc_method, s.unit])).toEqual([
      ["cold_water", "meter_single", "m3"],
      ["hot_water", "meter_single", "m3"],
      ["electricity", "meter_day_night", "kwh"],
      ["heating", "manual_amount", null],
      ["osbb", "manual_amount", null],
    ]);

    await ok("POST", "/meters", { flat_service_id: cold.id, label: "Кухня", installed_on: "2025-01-01", initial_single_milli: milli(120.5) });
    await ok("POST", "/meters", { flat_service_id: cold.id, label: "Ванна", serial_number: "XK-77", installed_on: "2025-01-01", initial_single_milli: milli(80) });
    await ok("POST", "/meters", { flat_service_id: hot.id, label: "Ванна", installed_on: "2025-01-01", initial_single_milli: 0 });
    await ok("POST", "/meters", { flat_service_id: elA.id, label: "Основний", installed_on: "2025-01-01", initial_day_milli: milli(1000), initial_night_milli: milli(500) });

    await ok("POST", "/tariffs", { flat_service_id: cold.id, zone: "single", price_e4: e4(30), effective_from: "2025-01-01" });
    await ok("POST", "/tariffs", { flat_service_id: hot.id, zone: "single", price_e4: e4(105.5), effective_from: "2025-01-01" });
    await ok("POST", "/tariffs", { flat_service_id: elA.id, zone: "day", price_e4: e4(4.32), effective_from: "2025-01-01" });
    await ok("POST", "/tariffs", { flat_service_id: elA.id, zone: "night", price_e4: e4(2.16), effective_from: "2025-01-01" });

    // Flat B: its own names, single-rate electricity, its own tariff
    const b = await ok<Flat>("POST", "/flats", { name: "Квартира B" });
    const elB = await ok<FlatService>("POST", "/services", {
      flat_id: b.id,
      bill_kind_id: await kindId("electricity"),
      custom_name: "Світло",
      calc_method: "meter_single",
    });
    const net = await ok<FlatService>("POST", "/services", { flat_id: b.id, bill_kind_id: await kindId("internet"), custom_name: "Інтернет (Воля)", notes: "Договір 12345" });
    await ok("POST", "/meters", { flat_service_id: elB.id, label: "Основний", installed_on: "2024-06-01", initial_single_milli: milli(2000) });
    await ok("POST", "/tariffs", { flat_service_id: elB.id, zone: "single", price_e4: e4(4.32), effective_from: "2024-06-01" });

    // Read back what the Admin page shows
    const servicesA = await ok<FlatService[]>("GET", `/flats/${a.id}/services`);
    expect(servicesA).toHaveLength(5);
    const coldA = servicesA.find((s) => s.id === cold.id)!;
    expect(coldA.meters.map((m) => [m.label, m.initial_single_milli, m.is_active])).toEqual([
      ["Кухня", 120500, true],
      ["Ванна", 80000, true],
    ]);
    expect(coldA.tariffs).toMatchObject([{ zone: "single", price_e4: 300000, effective_from: "2025-01-01", deletable: true }]);
    expect(servicesA.find((s) => s.id === elA.id)!.tariffs.map((t) => [t.zone, t.price_e4])).toEqual([
      ["day", 43200],
      ["night", 21600],
    ]);

    const servicesB = await ok<FlatService[]>("GET", `/flats/${b.id}/services`);
    expect(servicesB.map((s) => [s.custom_name, s.calc_method, s.unit])).toEqual([
      ["Світло", "meter_single", "kwh"],
      ["Інтернет (Воля)", "manual_amount", null],
    ]);
    expect(servicesB[0]!.tariffs[0]!.price_e4).toBe(43200);
    expect(net.notes).toBe("Договір 12345");
  });
});

describe("bill kinds", () => {
  it("lists the seed, adds a kind, edits and archives it", async () => {
    const list = await ok<BillKind[]>("GET", "/bill-kinds");
    expect(list.map((k) => k.code)).toContain("cold_water");

    const gas = await ok<BillKind>("POST", "/bill-kinds", { code: "gas", name_uk: "Газ", name_en: "Gas", default_calc_method: "meter_single", default_unit: "m3" });
    expect(gas.sort_order).toBeGreaterThan(70);

    const renamed = await ok<BillKind>("PATCH", `/bill-kinds/${gas.id}`, { name_en: "Natural gas", archived: true });
    expect(renamed).toMatchObject({ name_en: "Natural gas", archived: true });
    expect((await ok<BillKind[]>("GET", "/bill-kinds")).map((k) => k.code)).not.toContain("gas");
    expect((await ok<BillKind[]>("GET", "/bill-kinds?include_archived=1")).map((k) => k.code)).toContain("gas");
  });

  it("rejects a duplicate code and a unit that doesn't fit the method", async () => {
    expect((await call("POST", "/bill-kinds", { code: "osbb", name_uk: "x", name_en: "x", default_calc_method: "manual_amount", default_unit: null })).body).toEqual({ error: "code_exists" });
    const bad = await call("POST", "/bill-kinds", { code: "rent", name_uk: "Оренда", name_en: "Rent", default_calc_method: "manual_amount", default_unit: "kwh" });
    expect(bad.status).toBe(400);
    expect(bad.body.issues).toEqual([{ path: "default_unit", code: "unit_not_allowed" }]);
    const noUnit = await call("POST", "/bill-kinds", { code: "steam", name_uk: "Пара", name_en: "Steam", default_calc_method: "meter_single", default_unit: null });
    expect(noUnit.body.issues).toEqual([{ path: "default_unit", code: "unit_required" }]);
  });

  it("switching a kind to manual clears its unit", async () => {
    const k = await ok<BillKind>("POST", "/bill-kinds", { code: "water_x", name_uk: "В", name_en: "W", default_calc_method: "meter_single", default_unit: "m3" });
    expect(await ok<BillKind>("PATCH", `/bill-kinds/${k.id}`, { default_calc_method: "manual_amount" })).toMatchObject({ default_unit: null });
  });
});

describe("flats", () => {
  it("renames and archives a flat; archived flats are hidden by default", async () => {
    const f = await ok<Flat>("POST", "/flats", { name: "Дача", address: "  " });
    expect(f.address).toBeNull(); // blank text becomes null
    expect(await ok<Flat>("PATCH", `/flats/${f.id}`, { name: "Дача (стара)", archived: true })).toMatchObject({ name: "Дача (стара)", archived: true });
    expect((await ok<Flat[]>("GET", "/flats")).map((x) => x.id)).not.toContain(f.id);
    expect((await ok<Flat[]>("GET", "/flats?include_archived=1")).map((x) => x.id)).toContain(f.id);
  });

  it("validates input and answers unknown ids with 404", async () => {
    const empty = await call("POST", "/flats", { name: "   " });
    expect(empty.status).toBe(400);
    expect(empty.body.issues[0].path).toBe("name");
    expect((await call("POST", "/flats", { name: "X", hacker: 1 })).status).toBe(400); // unknown fields rejected
    expect((await call("GET", "/flats/999999")).status).toBe(404);
    expect((await call("GET", "/flats/abc")).status).toBe(404);
    expect((await call("PATCH", "/flats/1", "not json")).status).toBe(400);
  });
});

describe("services", () => {
  async function flatWith(code: string, extra: Record<string, unknown> = {}) {
    const f = await ok<Flat>("POST", "/flats", { name: `F-${code}` });
    const s = await ok<FlatService>("POST", "/services", { flat_id: f.id, bill_kind_id: await kindId(code), ...extra });
    return { flat: f, service: s };
  }

  it("refuses the same bill kind twice in a flat unless the custom name differs", async () => {
    const { flat } = await flatWith("cold_water");
    const again = await call("POST", "/services", { flat_id: flat.id, bill_kind_id: await kindId("cold_water") });
    expect(again).toEqual({ status: 409, body: { error: "service_exists" } });
    await ok("POST", "/services", { flat_id: flat.id, bill_kind_id: await kindId("cold_water"), custom_name: "Вода (підвал)" });
  });

  it("changes name, visibility and order", async () => {
    const { service } = await flatWith("internet");
    const updated = await ok<FlatService>("PATCH", `/services/${service.id}`, { custom_name: "Kyivstar", is_visible: false, sort_order: 5 });
    expect(updated).toMatchObject({ custom_name: "Kyivstar", is_visible: false, sort_order: 5 });
  });

  it("asks for confirmation before changing the method of a service that has entries", async () => {
    const { service } = await flatWith("electricity");
    // No entries yet: changes freely, and the unit stays kWh.
    expect(await ok<FlatService>("PATCH", `/services/${service.id}`, { calc_method: "meter_single" })).toMatchObject({ calc_method: "meter_single", unit: "kwh" });

    await env.DB.prepare("INSERT INTO entries (flat_service_id, checked_on, amount_kop) VALUES (?, '2026-01-01', 100)").bind(service.id).run();
    const blocked = await call("PATCH", `/services/${service.id}`, { calc_method: "meter_day_night" });
    expect(blocked).toEqual({ status: 409, body: { error: "method_change_needs_confirm", entry_count: 1 } });
    expect(await ok<FlatService>("PATCH", `/services/${service.id}`, { calc_method: "meter_day_night", confirm_method_change: true })).toMatchObject({ calc_method: "meter_day_night" });
  });

  it("drops the unit when switching to a manual amount and restores the default when switching back", async () => {
    const { service } = await flatWith("hot_water");
    expect(await ok<FlatService>("PATCH", `/services/${service.id}`, { calc_method: "manual_amount" })).toMatchObject({ unit: null });
    expect(await ok<FlatService>("PATCH", `/services/${service.id}`, { calc_method: "meter_single" })).toMatchObject({ unit: "m3" });
  });

  it("rejects unknown flat or bill kind", async () => {
    const res = await call("POST", "/services", { flat_id: 999999, bill_kind_id: 1 });
    expect(res.body).toEqual({ error: "validation_error", issues: [{ path: "flat_id", code: "not_found" }] });
  });
});

describe("meters", () => {
  async function service(code: string, calc_method?: string) {
    const f = await ok<Flat>("POST", "/flats", { name: "M" });
    return ok<FlatService>("POST", "/services", { flat_id: f.id, bill_kind_id: await kindId(code), ...(calc_method ? { calc_method } : {}) });
  }

  it("needs the right starting values for the service's method", async () => {
    const water = await service("cold_water");
    const noInitial = await call("POST", "/meters", { flat_service_id: water.id, label: "Кухня", installed_on: "2026-01-01" });
    expect(noInitial.body.issues).toEqual([{ path: "initial_single_milli", code: "required" }]);
    const wrongZone = await call("POST", "/meters", { flat_service_id: water.id, label: "Кухня", installed_on: "2026-01-01", initial_single_milli: 0, initial_day_milli: 5 });
    expect(wrongZone.body.issues).toEqual([{ path: "initial_day_milli", code: "not_allowed" }]);

    const el = await service("electricity");
    const missingNight = await call("POST", "/meters", { flat_service_id: el.id, label: "Основний", installed_on: "2026-01-01", initial_day_milli: 0 });
    expect(missingNight.body.issues).toEqual([{ path: "initial_night_milli", code: "required" }]);

    const manual = await service("osbb");
    const notMetered = await call("POST", "/meters", { flat_service_id: manual.id, label: "X", installed_on: "2026-01-01", initial_single_milli: 0 });
    expect(notMetered.body.issues).toContainEqual({ path: "flat_service_id", code: "service_not_metered" });

    const badDate = await call("POST", "/meters", { flat_service_id: water.id, label: "X", installed_on: "2026-02-30", initial_single_milli: 0 });
    expect(badDate.body.issues).toEqual([{ path: "installed_on", code: "invalid_date" }]);
  });

  it("edits a meter, but locks starting values once readings exist", async () => {
    const water = await service("cold_water");
    const m = await ok<Meter>("POST", "/meters", { flat_service_id: water.id, label: "Кухня", installed_on: "2026-01-01", initial_single_milli: 100 });
    expect(await ok<Meter>("PATCH", `/meters/${m.id}`, { label: "Кухня (нова)", initial_single_milli: 200 })).toMatchObject({ label: "Кухня (нова)", initial_single_milli: 200 });

    const e = await env.DB.prepare("INSERT INTO entries (flat_service_id, checked_on, amount_kop) VALUES (?, '2026-02-01', 0) RETURNING id").bind(water.id).first<{ id: number }>();
    await env.DB.prepare(
      "INSERT INTO readings (entry_id, meter_id, zone, value_milli, prev_value_milli, price_e4, consumption_milli, line_amount_kop) VALUES (?, ?, 'single', 300, 200, 0, 100, 0)",
    ).bind(e!.id, m.id).run();
    expect(await call("PATCH", `/meters/${m.id}`, { initial_single_milli: 150 })).toEqual({ status: 409, body: { error: "meter_has_readings" } });
    expect(await ok<Meter>("PATCH", `/meters/${m.id}`, { serial_number: "SN-1" })).toMatchObject({ serial_number: "SN-1", reading_count: 1 });
  });

  it("replaces a meter: the old one is retired and points at the new one, which starts from its own value", async () => {
    const water = await service("cold_water");
    const old = await ok<Meter>("POST", "/meters", { flat_service_id: water.id, label: "Кухня", installed_on: "2020-01-01", initial_single_milli: milli(500) });
    const res = await ok<{ old: Meter; new: Meter }>("POST", `/meters/${old.id}/replace`, { label: "Кухня", serial_number: "NEW-1", installed_on: "2026-03-01", initial_single_milli: 0 });
    expect(res.old).toMatchObject({ id: old.id, is_active: false, replaced_by_meter_id: res.new.id });
    expect(res.new).toMatchObject({ is_active: true, initial_single_milli: 0, installed_on: "2026-03-01", replaced_by_meter_id: null });

    expect(await call("POST", `/meters/${old.id}/replace`, { label: "x", installed_on: "2026-04-01", initial_single_milli: 0 })).toEqual({ status: 409, body: { error: "meter_not_active" } });
    const early = await call("POST", `/meters/${res.new.id}/replace`, { label: "x", installed_on: "2026-01-01", initial_single_milli: 0 });
    expect(early.body.issues).toEqual([{ path: "installed_on", code: "before_old_meter" }]);

    const meters = await ok<Meter[]>("GET", `/services/${water.id}/meters`);
    expect(meters.map((m) => [m.id, m.is_active])).toEqual([
      [res.new.id, true],
      [old.id, false],
    ]);
  });
});

describe("tariffs", () => {
  async function metered(code = "cold_water") {
    const f = await ok<Flat>("POST", "/flats", { name: "T" });
    return ok<FlatService>("POST", "/services", { flat_id: f.id, bill_kind_id: await kindId(code) });
  }

  it("adds new prices as new rows, newest first, never overwriting", async () => {
    const s = await metered();
    await ok("POST", "/tariffs", { flat_service_id: s.id, zone: "single", price_e4: e4(25), effective_from: "2025-01-01" });
    await ok("POST", "/tariffs", { flat_service_id: s.id, zone: "single", price_e4: e4(30), effective_from: "2026-03-01" });
    const list = await ok<Tariff[]>("GET", `/services/${s.id}/tariffs`);
    expect(list.map((t) => [t.effective_from, t.price_e4])).toEqual([
      ["2026-03-01", 300000],
      ["2025-01-01", 250000],
    ]);
    const dup = await call("POST", "/tariffs", { flat_service_id: s.id, zone: "single", price_e4: e4(31), effective_from: "2026-03-01" });
    expect(dup).toEqual({ status: 409, body: { error: "tariff_exists" } });
  });

  it("only accepts zones that fit the service's method", async () => {
    const water = await metered("cold_water");
    expect((await call("POST", "/tariffs", { flat_service_id: water.id, zone: "day", price_e4: 1, effective_from: "2026-01-01" })).body.issues).toEqual([
      { path: "zone", code: "zone_not_in_method" },
    ]);
    const manual = await metered("internet");
    expect((await call("POST", "/tariffs", { flat_service_id: manual.id, zone: "single", price_e4: 1, effective_from: "2026-01-01" })).status).toBe(400);
  });

  it("deletes only a tariff no saved entry used", async () => {
    const s = await metered();
    const meter = await ok<Meter>("POST", "/meters", { flat_service_id: s.id, label: "K", installed_on: "2025-01-01", initial_single_milli: 0 });
    const old = await ok<Tariff>("POST", "/tariffs", { flat_service_id: s.id, zone: "single", price_e4: e4(25), effective_from: "2025-01-01" });
    const next = await ok<Tariff>("POST", "/tariffs", { flat_service_id: s.id, zone: "single", price_e4: e4(30), effective_from: "2026-03-01" });

    // An entry in February 2026 used the old price.
    const e = await env.DB.prepare("INSERT INTO entries (flat_service_id, checked_on, amount_kop) VALUES (?, '2026-02-10', 2500) RETURNING id").bind(s.id).first<{ id: number }>();
    await env.DB.prepare(
      "INSERT INTO readings (entry_id, meter_id, zone, value_milli, prev_value_milli, price_e4, consumption_milli, line_amount_kop) VALUES (?, ?, 'single', 1000, 0, 250000, 1000, 2500)",
    ).bind(e!.id, meter.id).run();

    const list = await ok<Tariff[]>("GET", `/services/${s.id}/tariffs`);
    expect(list.map((t) => [t.id, t.deletable])).toEqual([
      [next.id, true],
      [old.id, false],
    ]);
    expect(await call("DELETE", `/tariffs/${old.id}`)).toEqual({ status: 409, body: { error: "tariff_in_use" } });
    expect((await call("DELETE", `/tariffs/${next.id}`)).status).toBe(204);
    expect((await call("DELETE", `/tariffs/${next.id}`)).status).toBe(404);

    // Once the entry is deleted, the old tariff is free again.
    await env.DB.prepare("UPDATE entries SET deleted_at = datetime('now') WHERE id = ?").bind(e!.id).run();
    expect((await call("DELETE", `/tariffs/${old.id}`)).status).toBe(204);
  });
});

describe("PATCH /api/me", () => {
  it("changes display name, language and text size", async () => {
    const me = await ok("PATCH", "/me", { display_name: "Яна", locale: "en", font_scale: 150 }, 200);
    expect(me).toMatchObject({ email: "owner@example.com", display_name: "Яна", locale: "en", font_scale: 150 });
    expect((await call("PATCH", "/me", { font_scale: 200 })).status).toBe(400);
  });
});
