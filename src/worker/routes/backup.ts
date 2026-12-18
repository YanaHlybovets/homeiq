// Export everything as a ZIP (homeiq.json for restoring, plus CSV files for
// spreadsheets) and restore such a file into an empty database.
import { Hono } from "hono";
import {
  BACKUP_FORMAT,
  BACKUP_JSON_NAME,
  BACKUP_TABLE_NAMES,
  BACKUP_VERSION,
  backupSchema,
  columnsOf,
  type Backup,
  type BackupRow,
  type BackupTable,
  type ImportResult,
} from "../../shared/backup.ts";
import { todayInKyiv } from "../../shared/money.ts";
import { isZip, unzipFile, zip } from "../../shared/zip.ts";
import type { AppEnv } from "../auth.ts";
import { HttpError } from "../http.ts";

/** Uploads above this are refused before parsing (years of data fit in a few MB). */
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
/** Rows go into SQL as one JSON parameter; keep each well under D1's 2 MB value limit. */
const MAX_CHUNK_CHARS = 500_000;

const SERVICE_NAME = "COALESCE(s.custom_name, CASE WHEN ? = 'uk' THEN k.name_uk ELSE k.name_en END)";
const JOINS = `JOIN flat_services s ON s.id = e.flat_service_id
  JOIN flats f ON f.id = s.flat_id
  JOIN bill_kinds k ON k.id = s.bill_kind_id`;

const ENTRIES_CSV_SQL = `
SELECT e.id AS entry_id, f.name AS flat, ${SERVICE_NAME} AS service, e.checked_on, e.period,
       e.amount_kop, e.is_paid, e.paid_on, e.comment
FROM entries e ${JOINS}
WHERE e.deleted_at IS NULL
ORDER BY f.sort_order, f.id, e.checked_on, e.id`;

const READINGS_CSV_SQL = `
SELECT r.entry_id, f.name AS flat, ${SERVICE_NAME} AS service, m.label AS meter, r.zone, e.checked_on,
       r.prev_value_milli, r.value_milli, r.consumption_milli, s.unit, r.price_e4, r.line_amount_kop, r.source
FROM readings r
JOIN entries e ON e.id = r.entry_id
JOIN meters m ON m.id = r.meter_id
${JOINS}
WHERE e.deleted_at IS NULL
ORDER BY f.sort_order, f.id, e.checked_on, e.id, m.id, r.zone`;

type Row = Record<string, string | number | null>;

export const backup = new Hono<AppEnv>()
  .get("/export.zip", async (c) => {
    const db = c.env.DB;
    const locale = c.get("user").locale;
    const results = await db.batch<Row>([
      ...BACKUP_TABLE_NAMES.map((t) => db.prepare(`SELECT ${columnsOf(t).join(", ")} FROM ${t} ORDER BY id`)),
      db.prepare(ENTRIES_CSV_SQL).bind(locale),
      db.prepare(READINGS_CSV_SQL).bind(locale),
    ]);
    const tables = Object.fromEntries(BACKUP_TABLE_NAMES.map((t, i) => [t, results[i]!.results])) as Backup["tables"];
    const data: Backup = { format: BACKUP_FORMAT, version: BACKUP_VERSION, exported_at: new Date().toISOString(), tables };
    const entriesCsv = results[BACKUP_TABLE_NAMES.length]!.results;
    const readingsCsv = results[BACKUP_TABLE_NAMES.length + 1]!.results;

    const enc = new TextEncoder();
    const archive = zip([
      { name: BACKUP_JSON_NAME, data: enc.encode(JSON.stringify(data, null, 1)) },
      { name: "entries.csv", data: enc.encode(entriesToCsv(entriesCsv)) },
      { name: "readings.csv", data: enc.encode(readingsToCsv(readingsCsv)) },
    ]);
    return new Response(archive, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="homeiq-backup-${todayInKyiv()}.zip"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .post("/import", async (c) => {
    const declared = Number(c.req.header("Content-Length") ?? 0);
    if (declared > MAX_IMPORT_BYTES) throw new HttpError(400, "import_too_large");
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length > MAX_IMPORT_BYTES) throw new HttpError(400, "import_too_large");

    const parsed = backupSchema.safeParse(await readBackupFile(bytes));
    if (!parsed.success) throw new HttpError(400, "import_invalid");
    const data = parsed.data as Backup;

    const db = c.env.DB;
    const used = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM flats) + (SELECT COUNT(*) FROM flat_services) + (SELECT COUNT(*) FROM meters)
              + (SELECT COUNT(*) FROM tariffs) + (SELECT COUNT(*) FROM entries) + (SELECT COUNT(*) FROM readings) AS n`,
      )
      .first<{ n: number }>();
    if ((used?.n ?? 0) > 0) throw new HttpError(409, "import_not_empty");

    try {
      // One batch = one transaction: either everything is restored or nothing is.
      await db.batch(importStatements(db, data));
    } catch (err) {
      // Broken references or values the schema refuses (CHECK, UNIQUE, FOREIGN KEY).
      console.warn(JSON.stringify({ event: "import_rejected", reason: err instanceof Error ? err.message : String(err) }));
      throw new HttpError(400, "import_invalid");
    }
    const imported = Object.fromEntries(BACKUP_TABLE_NAMES.map((t) => [t, data.tables[t].length])) as ImportResult["imported"];
    return c.json<ImportResult>({ imported });
  });

/** The backup JSON from a ZIP made by the export, or a bare homeiq.json. */
async function readBackupFile(bytes: Uint8Array): Promise<unknown> {
  let text: string;
  try {
    const json = isZip(bytes) ? await unzipFile(bytes, BACKUP_JSON_NAME) : bytes;
    if (!json) throw new Error("no backup file in the archive");
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(json);
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "import_unreadable");
  }
}

/** INSERT … SELECT FROM json_each(?): a whole table in a few statements, with bound values only. */
function insertRows(db: D1Database, table: BackupTable, rows: BackupRow[], exprs: Record<string, string> = {}, cols = columnsOf(table)): D1PreparedStatement[] {
  const select = cols.map((col) => exprs[col] ?? `json_extract(value, '$.${col}')`).join(", ");
  const sql = `INSERT INTO ${table} (${cols.join(", ")}) SELECT ${select} FROM json_each(?)`;
  return chunks(rows).map((part) => db.prepare(sql).bind(JSON.stringify(part)));
}

function chunks(rows: BackupRow[]): BackupRow[][] {
  const out: BackupRow[][] = [];
  let current: BackupRow[] = [];
  let size = 0;
  for (const row of rows) {
    const len = JSON.stringify(row).length;
    if (current.length > 0 && size + len > MAX_CHUNK_CHARS) {
      out.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += len;
  }
  if (current.length > 0) out.push(current);
  return out;
}

function importStatements(db: D1Database, data: Backup): D1PreparedStatement[] {
  const t = data.tables;
  // Users are matched by email: the person importing already has a row (with
  // their own id), so entries point at users through their email instead of the old id.
  const emailById = new Map(t.users.map((u) => [u.id, u.email]));
  const byEmail = (col: string) => `(SELECT id FROM users WHERE email = json_extract(value, '$.${col}'))`;
  const entries = t.entries.map((e) => ({ ...e, created_by: emailById.get(e.created_by as number) ?? null, updated_by: emailById.get(e.updated_by as number) ?? null }));
  const replaced = t.meters.filter((m) => m.replaced_by_meter_id !== null).map((m) => ({ id: m.id ?? null, replaced_by_meter_id: m.replaced_by_meter_id ?? null }));

  return [
    ...insertUsers(db, t.users),
    // A fresh database has the starting bill kinds from the migration; the backup's own replace them.
    db.prepare("DELETE FROM bill_kinds"),
    ...insertRows(db, "bill_kinds", t.bill_kinds),
    ...insertRows(db, "flats", t.flats),
    ...insertRows(db, "flat_services", t.flat_services),
    // A meter can point at its replacement, which may come later in the list: link them afterwards.
    ...insertRows(db, "meters", t.meters, { replaced_by_meter_id: "NULL" }),
    ...chunks(replaced).map((part) =>
      db
        .prepare(
          `UPDATE meters SET replaced_by_meter_id = (SELECT json_extract(value, '$.replaced_by_meter_id') FROM json_each(?) WHERE json_extract(value, '$.id') = meters.id)
           WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?))`,
        )
        .bind(JSON.stringify(part), JSON.stringify(part)),
    ),
    ...insertRows(db, "tariffs", t.tariffs),
    ...insertRows(db, "entries", entries, { created_by: byEmail("created_by"), updated_by: byEmail("updated_by") }),
    ...insertRows(db, "readings", t.readings),
  ];
}

function insertUsers(db: D1Database, users: BackupRow[]): D1PreparedStatement[] {
  const cols = ["email", "display_name", "locale", "font_scale", "created_at"];
  const select = cols.map((col) => `json_extract(value, '$.${col}')`).join(", ");
  // A person who already has a row (the one importing) gets their saved name and settings back.
  // "WHERE true" lets SQLite parse the upsert after a SELECT.
  const sql = `INSERT INTO users (${cols.join(", ")}) SELECT ${select} FROM json_each(?) WHERE true
    ON CONFLICT (email) DO UPDATE SET display_name = excluded.display_name, locale = excluded.locale, font_scale = excluded.font_scale, created_at = excluded.created_at`;
  return chunks(users).map((part) => db.prepare(sql).bind(JSON.stringify(part)));
}

// ------------------------------------------------------------------ CSV

/** An integer in thousandths / hundredths / … as a plain decimal: 16500, 2 → "165.00". */
export function fixed(value: number | null, scale: number): string {
  if (value === null) return "";
  const sign = value < 0 ? "-" : "";
  const s = String(Math.abs(value)).padStart(scale + 1, "0");
  return scale === 0 ? `${sign}${s}` : `${sign}${s.slice(0, -scale)}.${s.slice(-scale)}`;
}

/** A CSV cell; text that a spreadsheet would run as a formula is prefixed with '. */
function cell(v: unknown, text = false): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (text && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** UTF-8 with a byte-order mark, so Excel shows Cyrillic correctly; CRLF line ends. */
function csv(header: string[], rows: unknown[][], textCols: Set<number>): string {
  const lines = [header.join(","), ...rows.map((r) => r.map((v, i) => cell(v, textCols.has(i))).join(","))];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function entriesToCsv(rows: Row[]): string {
  return csv(
    ["entry_id", "flat", "service", "checked_on", "period", "amount_uah", "paid", "paid_on", "comment"],
    rows.map((r) => [r.entry_id, r.flat, r.service, r.checked_on, r.period, fixed(r.amount_kop as number, 2), r.is_paid ? "yes" : "no", r.paid_on, r.comment]),
    new Set([1, 2, 8]),
  );
}

function readingsToCsv(rows: Row[]): string {
  return csv(
    ["entry_id", "flat", "service", "meter", "zone", "checked_on", "previous", "current", "consumption", "unit", "price_uah", "amount_uah", "source"],
    rows.map((r) => [
      r.entry_id,
      r.flat,
      r.service,
      r.meter,
      r.zone,
      r.checked_on,
      fixed(r.prev_value_milli as number, 3),
      fixed(r.value_milli as number, 3),
      fixed(r.consumption_milli as number, 3),
      r.unit,
      fixed(r.price_e4 as number, 4),
      fixed(r.line_amount_kop as number, 2),
      r.source,
    ]),
    new Set([1, 2, 3]),
  );
}
