// Plain lists shared by the API and the web app. No dependencies, so the web
// bundle doesn't pull in the validation library just to list options.
export const CALC_METHODS = ["meter_single", "meter_day_night", "manual_amount"] as const;
export const UNITS = ["m3", "kwh"] as const;
export const ZONES = ["single", "day", "night"] as const;
