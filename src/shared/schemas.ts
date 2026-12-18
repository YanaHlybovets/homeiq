// Input validation for every API request body (zod). Shared with the web app
// so forms and API agree. All money, tariffs and meter values are integers here;
// the web app converts what people type with money.ts before sending.
import { z } from "zod";

import { CALC_METHODS, UNITS, ZONES } from "./constants.ts";
export { CALC_METHODS, UNITS, ZONES };

const isRealDate = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDate, { message: "invalid_date" });
const name = z.string().trim().min(1).max(100);
/** Optional free text: "" and whitespace become null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const sortOrder = z.number().int().min(-1_000_000).max(1_000_000);
const milli = z.number().int().min(0).max(1_000_000_000_000); // up to 1 billion units
const priceE4 = z.number().int().min(0).max(1_000_000_000); // up to 100,000 UAH per unit
export const calcMethodSchema = z.enum(CALC_METHODS);
export const unitSchema = z.enum(UNITS);
export const zoneSchema = z.enum(ZONES);

/** Metered methods need a unit; a manual amount has none. */
export function unitProblem(calcMethod: string, unit: string | null | undefined): "unit_not_allowed" | "unit_required" | null {
  if (calcMethod === "manual_amount") return unit ? "unit_not_allowed" : null;
  return unit ? null : "unit_required";
}

function unitFitsMethod(v: { calc_method: string; unit: string | null }, ctx: z.RefinementCtx) {
  const problem = unitProblem(v.calc_method, v.unit);
  if (problem) ctx.addIssue({ code: "custom", path: ["default_unit"], message: problem });
}

// ---------------------------------------------------------------- bill kinds

export const billKindCreateSchema = z
  .object({
    code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    name_uk: name,
    name_en: name,
    default_calc_method: calcMethodSchema,
    default_unit: unitSchema.nullable(),
    icon: optionalText(16),
    sort_order: sortOrder.optional(),
  })
  .strict()
  .superRefine((v, ctx) => unitFitsMethod({ calc_method: v.default_calc_method, unit: v.default_unit }, ctx));

export const billKindUpdateSchema = z
  .object({
    name_uk: name,
    name_en: name,
    default_calc_method: calcMethodSchema,
    default_unit: unitSchema.nullable(),
    icon: optionalText(16),
    sort_order: sortOrder,
    archived: z.boolean(),
  })
  .partial()
  .strict();

// ---------------------------------------------------------------- flats

export const flatCreateSchema = z
  .object({ name, address: optionalText(200), notes: optionalText(2000), sort_order: sortOrder.optional() })
  .strict();

export const flatUpdateSchema = z
  .object({ name, address: optionalText(200), notes: optionalText(2000), sort_order: sortOrder, archived: z.boolean() })
  .partial()
  .strict();

// ---------------------------------------------------------------- services

export const serviceCreateSchema = z
  .object({
    flat_id: z.number().int().positive(),
    bill_kind_id: z.number().int().positive(),
    custom_name: optionalText(100),
    /** Defaults to the bill kind's method and unit. */
    calc_method: calcMethodSchema.optional(),
    unit: unitSchema.nullable().optional(),
    is_visible: z.boolean().optional(),
    sort_order: sortOrder.optional(),
    notes: optionalText(2000),
  })
  .strict();

export const serviceUpdateSchema = z
  .object({
    custom_name: optionalText(100),
    calc_method: calcMethodSchema,
    unit: unitSchema.nullable(),
    is_visible: z.boolean(),
    sort_order: sortOrder,
    notes: optionalText(2000),
    /** Must be true to change the method of a service that already has entries. */
    confirm_method_change: z.boolean(),
  })
  .partial()
  .strict();

// ---------------------------------------------------------------- meters

const meterFields = {
  label: name,
  serial_number: optionalText(100),
  installed_on: dateSchema,
  initial_single_milli: milli.nullable().optional(),
  initial_day_milli: milli.nullable().optional(),
  initial_night_milli: milli.nullable().optional(),
};

export const meterCreateSchema = z.object({ flat_service_id: z.number().int().positive(), ...meterFields }).strict();
export const meterUpdateSchema = z.object(meterFields).partial().strict();
/** The new meter that replaces an old one. */
export const meterReplaceSchema = z.object(meterFields).strict();

// ---------------------------------------------------------------- tariffs

export const tariffCreateSchema = z
  .object({ flat_service_id: z.number().int().positive(), zone: zoneSchema, price_e4: priceE4, effective_from: dateSchema })
  .strict();

// ---------------------------------------------------------------- entries

const id = z.number().int().positive();
const readingInputSchema = z
  .object({ meter_id: id, zone: zoneSchema, value_milli: milli, source: z.enum(["manual", "photo_ai"]).optional() })
  .strict();
const entryFields = {
  checked_on: dateSchema,
  /** Metered services: one per meter x zone. */
  readings: z.array(readingInputSchema).max(50),
  /** Manual services: the amount from the bill, in kopecks (negative = a credit). */
  amount_kop: z.number().int().min(-100_000_000_00).max(100_000_000_00),
  is_paid: z.boolean(),
  /** Set to today when marked paid without a date; cleared when unpaid. */
  paid_on: dateSchema.nullish(),
  comment: optionalText(2000),
};

export const entryCreateSchema = z
  .object({ flat_service_id: id, ...entryFields })
  .partial({ readings: true, amount_kop: true, is_paid: true, paid_on: true, comment: true })
  .strict();
export const entryUpdateSchema = z.object(entryFields).partial().strict();
/** The calculation for a form, without saving. `entry_id` when editing a saved entry. */
export const entryPreviewSchema = z
  .object({ flat_service_id: id, entry_id: id.optional(), checked_on: dateSchema, readings: entryFields.readings })
  .strict();
export const entryPaidSchema = z.object({ is_paid: z.boolean(), paid_on: dateSchema.nullish() }).strict();

// ---------------------------------------------------------------- meter photo

/** A JPEG/PNG/WebP photo as a data URL, already shrunk in the browser (about 1280 px, well under 3 MB). */
export const readMeterSchema = z
  .object({
    image: z.string().max(3_000_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/),
    meter_id: id,
    zone: zoneSchema,
    /** The previous value shown in the form, for the plausibility check. */
    prev_milli: milli.nullable(),
  })
  .strict();
export type ReadMeter = z.input<typeof readMeterSchema>;

// ---------------------------------------------------------------- me

export const meUpdateSchema = z
  .object({ display_name: name, locale: z.enum(["uk", "en"]), font_scale: z.union([z.literal(100), z.literal(125), z.literal(150)]) })
  .partial()
  .strict();

export type BillKindCreate = z.input<typeof billKindCreateSchema>;
export type BillKindUpdate = z.input<typeof billKindUpdateSchema>;
export type FlatCreate = z.input<typeof flatCreateSchema>;
export type FlatUpdate = z.input<typeof flatUpdateSchema>;
export type ServiceCreate = z.input<typeof serviceCreateSchema>;
export type ServiceUpdate = z.input<typeof serviceUpdateSchema>;
export type MeterCreate = z.input<typeof meterCreateSchema>;
export type MeterUpdate = z.input<typeof meterUpdateSchema>;
export type MeterReplace = z.input<typeof meterReplaceSchema>;
export type TariffCreate = z.input<typeof tariffCreateSchema>;
/** Another user's settings: name and default language (text size stays personal). */
export const userUpdateSchema = z.object({ display_name: name, locale: z.enum(["uk", "en"]) }).partial().strict();
export type UserUpdate = z.input<typeof userUpdateSchema>;

export type MeUpdate = z.input<typeof meUpdateSchema>;
export type EntryCreate = z.input<typeof entryCreateSchema>;
export type EntryUpdate = z.input<typeof entryUpdateSchema>;
export type EntryPreview = z.input<typeof entryPreviewSchema>;
export type EntryPaid = z.input<typeof entryPaidSchema>;
