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
