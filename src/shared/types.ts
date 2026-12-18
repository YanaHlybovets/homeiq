// Types shared by the Worker (API) and the React app.

export type Locale = "uk" | "en";
export type FontScale = 100 | 125 | 150;

export interface User {
  id: number;
  email: string;
  display_name: string;
  locale: Locale;
  font_scale: FontScale;
}

/** Every API error has this shape; `error` is a stable code the UI translates. */
export interface ApiError {
  error: string;
}

export type CalcMethod = "meter_single" | "meter_day_night" | "manual_amount";
export type Unit = "m3" | "kwh";
export type Zone = "single" | "day" | "night";

export interface BillKind {
  id: number;
  code: string;
  name_uk: string;
  name_en: string;
  default_calc_method: CalcMethod;
  default_unit: Unit | null;
  icon: string | null;
  sort_order: number;
  archived: boolean;
}

export interface Flat {
  id: number;
  name: string;
  address: string | null;
  notes: string | null;
  sort_order: number;
  archived: boolean;
}

export interface Meter {
  id: number;
  flat_service_id: number;
  label: string;
  serial_number: string | null;
  installed_on: string;
  initial_single_milli: number | null;
  initial_day_milli: number | null;
  initial_night_milli: number | null;
  is_active: boolean;
  replaced_by_meter_id: number | null;
  /** How many saved readings use this meter (initial values are locked once > 0). */
  reading_count: number;
}

export interface Tariff {
  id: number;
  flat_service_id: number;
  zone: Zone;
  price_e4: number;
  effective_from: string;
  /** False once a saved entry falls in this tariff's period; then it can't be deleted. */
  deletable: boolean;
}

export interface FlatService {
  id: number;
  flat_id: number;
  bill_kind_id: number;
  bill_kind_code: string;
  bill_kind_name_uk: string;
  bill_kind_name_en: string;
  custom_name: string | null;
  calc_method: CalcMethod;
  unit: Unit | null;
  is_visible: boolean;
  sort_order: number;
  notes: string | null;
  entry_count: number;
  meters: Meter[];
  tariffs: Tariff[];
}

/** Validation errors: which field and why (a stable code the UI translates). */
export interface ApiValidationError extends ApiError {
  error: "validation_error";
  issues: { path: string; code: string }[];
}

export interface Reading {
  id: number;
  meter_id: number;
  meter_label: string;
  zone: Zone;
  value_milli: number;
  prev_value_milli: number;
  price_e4: number;
  consumption_milli: number;
  line_amount_kop: number;
  source: "manual" | "photo_ai";
}

export interface Entry {
  id: number;
  flat_service_id: number;
  flat_id: number;
  service_name_uk: string;
  service_name_en: string;
  custom_name: string | null;
  calc_method: CalcMethod;
  unit: Unit | null;
  checked_on: string;
  period: string;
  amount_kop: number;
  is_paid: boolean;
  paid_on: string | null;
  comment: string | null;
  readings: Reading[];
}

/** Another entry whose amount changed because an earlier one was edited, added or deleted. */
export interface Recalculated {
  entry_id: number;
  checked_on: string;
  old_amount_kop: number;
  new_amount_kop: number;
}

export interface EntrySaved {
  entry: Entry;
  recalculated: Recalculated[];
}

/** What the entry form needs: previous value per meter and zone, and the tariff on the date. */
export interface PreviousValues {
  flat_service_id: number;
  calc_method: CalcMethod;
  unit: Unit | null;
  date: string;
  meters: {
    id: number;
    label: string;
    zones: { zone: Zone; prev_milli: number | null; prev_date: string | null }[];
  }[];
  /** Price per zone in effect on the date; null = no tariff yet. */
  prices: Partial<Record<Zone, number | null>>;
}

export interface UnpaidEntry {
  id: number;
  flat_id: number;
  flat_name: string;
  flat_service_id: number;
  service_name_uk: string;
  service_name_en: string;
  custom_name: string | null;
  checked_on: string;
  amount_kop: number;
}

export interface OverviewStats {
  period: string; // YYYY-MM selected
  month_total_kop: number;
  year_total_kop: number;
  /** Every unpaid entry, whatever its month, oldest first. */
  unpaid: { total_kop: number; count: number; entries: UnpaidEntry[] };
  flats: { flat_id: number; name: string; month_total_kop: number; paid_count: number; unpaid_count: number }[];
  /** The 12 months ending with the selected one; amounts per flat id. */
  last12: { period: string; by_flat: Record<string, number> }[];
  /** Month 1–12 of the selected year and the year before. */
  yoy: { month: number; this_year_kop: number; last_year_kop: number }[];
  by_kind: { bill_kind_id: number; name_uk: string; name_en: string; total_kop: number }[];
}

export interface FlatStats {
  flat_id: number;
  year: number;
  monthly: { month: number; this_year_kop: number; last_year_kop: number }[];
  by_service: { flat_service_id: number; name_uk: string; name_en: string; custom_name: string | null; this_year_kop: number; last_year_kop: number }[];
  consumption: {
    flat_service_id: number;
    name_uk: string;
    name_en: string;
    custom_name: string | null;
    unit: Unit | null;
    months: { month: number; this_year_milli: number; last_year_milli: number }[];
  }[];
}

/** What the meter photo recognition found. The form pre-fills it; the user confirms. */
export interface MeterReading {
  /** null when nothing usable was read. */
  value_milli: number | null;
  /** As the model wrote it, for the "Recognised: …" message. */
  raw: string;
  confidence: "high" | "medium" | "low";
  /** Why confidence was lowered, if it was. */
  reason: "below_previous" | "implausible_jump" | "unreadable" | "too_many_decimals" | null;
  notes: string;
}
