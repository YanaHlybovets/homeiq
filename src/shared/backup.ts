// The backup file format (homeiq.json inside the export ZIP). One list of
// columns per table drives the export query, the import validation and the
// import SQL, so the three can't drift apart. Column names never come from
// the uploaded file.
import { z } from "zod";

export const BACKUP_FORMAT = "homeiq-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_JSON_NAME = "homeiq.json";

type ColType = "int" | "int?" | "text" | "text?";

/** Tables in insert order (parents before children). `ai_usage` is not backed up. */
export const BACKUP_TABLES = {
  users: { id: "int", email: "text", display_name: "text", locale: "text", font_scale: "int", created_at: "text" },
  bill_kinds: {
    id: "int",
    code: "text",
    name_uk: "text",
    name_en: "text",
    default_calc_method: "text",
    default_unit: "text?",
    icon: "text?",
    sort_order: "int",
    archived: "int",
  },
  flats: { id: "int", name: "text", address: "text?", notes: "text?", sort_order: "int", archived: "int", created_at: "text" },
  flat_services: {
    id: "int",
    flat_id: "int",
    bill_kind_id: "int",
    custom_name: "text?",
    calc_method: "text",
    unit: "text?",
    is_visible: "int",
    sort_order: "int",
    notes: "text?",
  },
  meters: {
    id: "int",
    flat_service_id: "int",
    label: "text",
    serial_number: "text?",
    installed_on: "text",
    initial_single_milli: "int?",
    initial_day_milli: "int?",
    initial_night_milli: "int?",
    is_active: "int",
    replaced_by_meter_id: "int?",
  },
  tariffs: { id: "int", flat_service_id: "int", zone: "text", price_e4: "int", effective_from: "text" },
  // `period` is a generated column: SQLite fills it in from checked_on.
  entries: {
    id: "int",
    flat_service_id: "int",
    checked_on: "text",
    amount_kop: "int",
    is_paid: "int",
    paid_on: "text?",
    comment: "text?",
    created_by: "int?",
    created_at: "text",
    updated_by: "int?",
    updated_at: "text",
    deleted_at: "text?",
  },
  readings: {
    id: "int",
    entry_id: "int",
    meter_id: "int",
    zone: "text",
    value_milli: "int",
    prev_value_milli: "int",
    price_e4: "int",
    consumption_milli: "int",
    line_amount_kop: "int",
    source: "text",
  },
} as const satisfies Record<string, Record<string, ColType>>;

export type BackupTable = keyof typeof BACKUP_TABLES;
export const BACKUP_TABLE_NAMES = Object.keys(BACKUP_TABLES) as BackupTable[];
export const columnsOf = (table: BackupTable): string[] => Object.keys(BACKUP_TABLES[table]);

const id = z.number().int().safe();
const zodFor: Record<ColType, z.ZodType> = {
  int: id,
  "int?": id.nullable(),
  text: z.string().max(100_000),
  "text?": z.string().max(100_000).nullable(),
};

const rowSchema = (cols: Record<string, ColType>) =>
  z.strictObject(Object.fromEntries(Object.entries(cols).map(([k, t]) => [k, zodFor[t]])) as Record<string, z.ZodType>);

export const backupSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(BACKUP_VERSION),
  exported_at: z.string(),
  tables: z.strictObject(
    Object.fromEntries(BACKUP_TABLE_NAMES.map((t) => [t, z.array(rowSchema(BACKUP_TABLES[t])).max(500_000)])) as unknown as Record<BackupTable, z.ZodType>,
  ),
});

export type BackupRow = Record<string, string | number | null>;
export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exported_at: string;
  tables: Record<BackupTable, BackupRow[]>;
}

/** What POST /api/import answers with: rows restored per table. */
export type ImportResult = { imported: Record<BackupTable, number> };
