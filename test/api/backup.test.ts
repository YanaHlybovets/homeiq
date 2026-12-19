import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { BACKUP_TABLE_NAMES, columnsOf, type Backup } from "../../src/shared/backup.ts";
import type { EntrySaved, Flat, FlatService, Meter } from "../../src/shared/types.ts";
import { crc32, unzipFile, zip } from "../../src/shared/zip.ts";
import { fixed } from "../../src/worker/routes/backup.ts";
import app from "../../src/worker/index.ts";
import { call, devEnv, kindId, ok } from "./client.ts";

const db = env.DB;

async function exportZip(): Promise<{ res: Response; bytes: Uint8Array }> {
  const res = await app.request("/api/export.zip", {}, devEnv);
  return { res, bytes: new Uint8Array(await res.arrayBuffer()) };
}

async function importFile(bytes: Uint8Array | string, type = "application/zip") {
  const res = await app.request("/api/import", { method: "POST", headers: { "Content-Type": type }, body: bytes }, devEnv);
  return { status: res.status, body: (await res.json()) as any };
}

const text = (b: Uint8Array | null) => new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(b!);

/** Every backed-up table, with user ids replaced by emails (ids differ after a restore). */
async function dump() {
  const out: Record<string, unknown[]> = {};
  const users = (await db.prepare("SELECT id, email FROM users").all<{ id: number; email: string }>()).results;
  const email = (id: unknown) => users.find((u) => u.id === id)?.email ?? null;
  for (const t of BACKUP_TABLE_NAMES) {
    const cols = t === "entries" ? [...columnsOf(t), "period"] : columnsOf(t);
    const rows = (await db.prepare(`SELECT ${cols.join(", ")} FROM ${t} ORDER BY id`).all<Record<string, unknown>>()).results;
    out[t] =
      t === "users"
        ? rows.map(({ id: _id, ...u }) => u).sort((a, b) => String(a.email).localeCompare(String(b.email)))
        : t === "entries"
          ? rows.map((e) => ({ ...e, created_by: email(e.created_by), updated_by: email(e.updated_by) }))
          : rows;
  }
  return out;
}

/** Leaves the database as a brand-new deploy has it: migrations applied, no data, one user. */
async function freshDatabase() {
  for (const t of ["readings", "entries", "tariffs"]) await db.prepare(`DELETE FROM ${t}`).run();
  await db.prepare("UPDATE meters SET replaced_by_meter_id = NULL").run();
  for (const t of ["meters", "flat_services", "flats", "bill_kinds", "users"]) await db.prepare(`DELETE FROM ${t}`).run();
  const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes("seed_bill_kinds"))!;
  for (const q of seed.queries) await db.prepare(q).run();
  // Someone else's row first, so the importing user's id differs from the exported one.
  await db.prepare("INSERT INTO users (id, email, display_name) VALUES (50, 'someone@example.com', 'x')").run();
  await ok("GET", "/me", undefined, 200);
}

/** Two flats with meters (one replaced), tariffs, entries (one paid, one deleted), a custom bill kind, two users. */
async function seedData() {
  await ok("GET", "/me", undefined, 200);
  await db.prepare("INSERT INTO users (email, display_name, locale, font_scale) VALUES ('mom@example.com', 'Мама', 'uk', 150)").run();
  const gas = await ok("POST", "/bill-kinds", { code: "gas", name_uk: "Газ", name_en: "Gas", default_calc_method: "meter_single", default_unit: "m3" });

  const a = await ok<Flat>("POST", "/flats", { name: "Квартира, \"А\"", address: "Київ" });
  const water = await ok<FlatService>("POST", "/services", { flat_id: a.id, bill_kind_id: await kindId("cold_water") });
  const kitchen = await ok<Meter>("POST", "/meters", { flat_service_id: water.id, label: "Кухня", installed_on: "2024-01-01", initial_single_milli: 120500 });
  const bath = await ok<Meter>("POST", "/meters", { flat_service_id: water.id, label: "Ванна", installed_on: "2024-01-01", initial_single_milli: 80000 });
  await ok("POST", "/tariffs", { flat_service_id: water.id, zone: "single", price_e4: 300000, effective_from: "2025-01-01" });
  const e1 = await ok<EntrySaved>("POST", "/entries", {
    flat_service_id: water.id,
    checked_on: "2026-11-03",
    readings: [
      { meter_id: kitchen.id, zone: "single", value_milli: 126000 },
      { meter_id: bath.id, zone: "single", value_milli: 84000 },
    ],
    comment: "=SUM(A1) — formula-looking",
  });
  await ok("PATCH", `/entries/${e1.entry.id}/paid`, { is_paid: true, paid_on: "2026-11-05" }, 200);
  const { new: kitchen2 } = await ok<{ new: Meter }>("POST", `/meters/${kitchen.id}/replace`, { label: "Кухня", installed_on: "2026-11-20", initial_single_milli: 0 });
  await ok<EntrySaved>("POST", "/entries", {
    flat_service_id: water.id,
    checked_on: "2026-12-03",
    readings: [
      { meter_id: kitchen2.id, zone: "single", value_milli: 2000 },
      { meter_id: bath.id, zone: "single", value_milli: 85500 },
    ],
  });
  // Entered by the other user.
  await db.prepare("UPDATE entries SET created_by = (SELECT id FROM users WHERE email = 'mom@example.com') WHERE id = ?").bind(e1.entry.id).run();

  const b = await ok<Flat>("POST", "/flats", { name: "Flat B" });
  const elec = await ok<FlatService>("POST", "/services", { flat_id: b.id, bill_kind_id: await kindId("electricity"), custom_name: "Світло" });
  const m = await ok<Meter>("POST", "/meters", { flat_service_id: elec.id, label: "Основний", installed_on: "2024-01-01", initial_day_milli: 1000000, initial_night_milli: 500000 });
  await ok("POST", "/tariffs", { flat_service_id: elec.id, zone: "day", price_e4: 43200, effective_from: "2025-01-01" });
  await ok("POST", "/tariffs", { flat_service_id: elec.id, zone: "night", price_e4: 21600, effective_from: "2025-01-01" });
  await ok("POST", "/entries", {
    flat_service_id: elec.id,
    checked_on: "2026-12-01",
    readings: [
      { meter_id: m.id, zone: "day", value_milli: 1150000 },
      { meter_id: m.id, zone: "night", value_milli: 560000 },
    ],
  });
  const gasService = await ok<FlatService>("POST", "/services", { flat_id: b.id, bill_kind_id: gas.id, calc_method: "manual_amount", unit: null });
  const deleted = await ok<EntrySaved>("POST", "/entries", { flat_service_id: gasService.id, checked_on: "2026-12-02", amount_kop: -1550 });
  await ok("DELETE", `/entries/${deleted.entry.id}`, undefined, 200);
}

describe("export and import", () => {
  it("exports a ZIP that restores every row into a fresh database, then refuses to import over data", async () => {
    await seedData();
    const before = await dump();
    const { res, bytes } = await exportZip();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="homeiq-backup-\d{4}-\d{2}-\d{2}\.zip"$/);

    const backup = JSON.parse(text(await unzipFile(bytes, "homeiq.json"))) as Backup;
    expect(backup).toMatchObject({ format: "homeiq-backup", version: 1 });
    expect(backup.tables.entries).toHaveLength(4); // the deleted one too
    expect(backup.tables.users.map((u) => u.email).sort()).toEqual(["mom@example.com", "owner@example.com"]);

    // CSV for spreadsheets: BOM, CRLF, decimals, quoting, formula guard, no deleted entries.
    const entriesCsv = text(await unzipFile(bytes, "entries.csv"));
    expect(entriesCsv.startsWith("\uFEFFentry_id,flat,service,checked_on,period,amount_uah,paid,paid_on,comment\r\n")).toBe(true);
    const lines = entriesCsv.slice(1).trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(`1,"Квартира, ""А""",Холодна вода,2026-11-03,2026-11,285.00,yes,2026-11-05,'=SUM(A1) — formula-looking`);
    expect(lines.find((l) => l.includes("Світло"))).toMatch(/,777\.60,no,,$/);
    const readingsCsv = text(await unzipFile(bytes, "readings.csv"));
    expect(readingsCsv).toContain(",Кухня,single,2026-11-03,120.500,126.000,5.500,m3,30.0000,165.00,manual\r\n");

    await freshDatabase();
    const restored = await importFile(bytes);
    expect(restored).toEqual({
      status: 200,
      body: { imported: { users: 2, bill_kinds: 8, flats: 2, flat_services: 3, meters: 4, tariffs: 3, entries: 4, readings: 6 } },
    });
    const after = await dump();
    // The extra user from the fresh database stays; everything else is identical.
    after.users = after.users!.filter((u: any) => u.email !== "someone@example.com");
    expect(after).toEqual(before);
    // The restored data works through the API as before.
    const flats = await ok<Flat[]>("GET", "/flats", undefined, 200);
    expect(flats.map((f) => f.name)).toEqual(['Квартира, "А"', "Flat B"]);

    expect(await importFile(bytes)).toEqual({ status: 409, body: { error: "import_not_empty" } });
  });

  it("refuses unreadable, invalid and inconsistent files without writing anything", async () => {
    await freshDatabase();
    expect(await importFile(new Uint8Array([1, 2, 3]))).toEqual({ status: 400, body: { error: "import_unreadable" } });
    expect(await importFile(zip([{ name: "other.txt", data: new Uint8Array([1]) }]))).toEqual({ status: 400, body: { error: "import_unreadable" } });
    expect(await importFile('{"format":"something-else"}', "application/json")).toEqual({ status: 400, body: { error: "import_invalid" } });

    const empty = Object.fromEntries(BACKUP_TABLE_NAMES.map((t) => [t, []]));
    const base = { format: "homeiq-backup", version: 1, exported_at: "2026-12-18T00:00:00Z" };
    const flat = { id: 1, name: "A", address: null, notes: null, sort_order: 0, archived: 0, created_at: "2026-01-01 00:00:00" };
    // An unknown column is refused by the schema.
    expect(await importFile(JSON.stringify({ ...base, tables: { ...empty, flats: [{ ...flat, extra: 1 }] } }), "application/json")).toEqual({ status: 400, body: { error: "import_invalid" } });
    // A service pointing at a missing bill kind fails inside the transaction: the flat before it is rolled back too.
    const service = { id: 1, flat_id: 1, bill_kind_id: 999, custom_name: null, calc_method: "manual_amount", unit: null, is_visible: 1, sort_order: 0, notes: null };
    expect(await importFile(JSON.stringify({ ...base, tables: { ...empty, flats: [flat], flat_services: [service] } }), "application/json")).toEqual({ status: 400, body: { error: "import_invalid" } });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM flats").first("n")).toBe(0);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM bill_kinds").first("n")).toBe(7);

    // A bare homeiq.json works as well as the ZIP.
    expect(await importFile(JSON.stringify({ ...base, tables: { ...empty, flats: [flat] } }), "application/json")).toMatchObject({ status: 200 });
  });

  it("needs a login", async () => {
    const res = await app.request("/api/export.zip", {}, env);
    expect(res.status).toBe(401);
  });
});

describe("backup format", () => {
  it("covers every column of every table (a new migration's column must be added to BACKUP_TABLES)", async () => {
    const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((r) => r.name);
    // ai_usage is a daily counter, not data worth restoring.
    expect(tables.filter((t) => t !== "ai_usage").sort()).toEqual([...BACKUP_TABLE_NAMES].sort());
    for (const t of BACKUP_TABLE_NAMES) {
      // table_xinfo lists generated columns too (hidden = 2 or 3); those are never written.
      const cols = (await db.prepare(`SELECT name, hidden FROM pragma_table_xinfo('${t}')`).all<{ name: string; hidden: number }>()).results;
      expect(cols.filter((c) => c.hidden === 0).map((c) => c.name), t).toEqual(columnsOf(t));
    }
  });
});

describe("zip", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("reads back what it writes, and reads deflated entries made by other tools", async () => {
    const enc = new TextEncoder();
    const original = enc.encode("Холодна вода ".repeat(200));
    const archive = zip([{ name: "a.txt", data: enc.encode("a") }, { name: "folder/homeiq.json", data: original }]);
    expect(text(await unzipFile(archive, "a.txt"))).toBe("a");
    expect(await unzipFile(archive, "homeiq.json")).toEqual(original);
    expect(await unzipFile(archive, "missing")).toBeNull();

    // Re-pack the second file with deflate, as an operating system's "compress" would.
    const deflated = new Uint8Array(await new Response(new Blob([original]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const packed = zip([{ name: "homeiq.json", data: deflated }]);
    const v = new DataView(packed.buffer);
    const central = packed.length - 22 - (46 + "homeiq.json".length);
    for (const [method, crcAt, sizeAt] of [[8, 14, 22], [central + 10, central + 16, central + 24]] as const) {
      v.setUint16(method, 8, true);
      v.setUint32(crcAt, crc32(original), true);
      v.setUint32(sizeAt, original.length, true);
    }
    expect(await unzipFile(packed, "homeiq.json")).toEqual(original);
  });

  it("writes integers as plain decimals", () => {
    expect([fixed(16500, 2), fixed(-1550, 2), fixed(5, 2), fixed(120500, 3), fixed(300000, 4), fixed(null, 2)]).toEqual(["165.00", "-15.50", "0.05", "120.500", "30.0000", ""]);
  });
});
