// Parsing what people type and formatting numbers for display.
// Values are integers with a fixed number of decimals ("scale"):
//   kopecks: scale 2, meter values (milli): scale 3, tariffs (e4): scale 4.

export type { Locale } from "./types.ts";
import type { Locale } from "./types.ts";

const NBSP = " ";

/**
 * Parses a decimal typed by a person into an integer with `scale` decimals.
 * Accepts "," or "." as the decimal separator and spaces as thousands
 * separators ("1 234,5"). Returns null for anything else, including more
 * decimals than `scale` allows (never rounds silently).
 */
export function parseDecimal(input: string, scale: number, { allowNegative = false } = {}): number | null {
  const s = input.trim().replace(/[\s  ]/g, "");
  const m = /^(-)?(\d+)(?:[.,](\d*))?$|^(-)?[.,](\d+)$/.exec(s);
  if (!m) return null;
  const negative = Boolean(m[1] ?? m[4]);
  if (negative && !allowNegative) return null;
  const whole = m[2] ?? "0";
  const frac = m[3] ?? m[5] ?? "";
  if (frac.length > scale) return null;
  const digits = (whole + frac.padEnd(scale, "0")).replace(/^0+(?=\d)/, "");
  const n = Number(digits);
  if (!Number.isSafeInteger(n)) return null;
  return negative && n !== 0 ? -n : n;
}

/** "165,00" / "165.5" → 16500 / 16550 kopecks. Amounts may be negative (a credit on the bill). */
export const parseAmountKop = (input: string): number | null => parseDecimal(input, 2, { allowNegative: true });
/** "126,000" / "126.5" → 126000 / 126500 thousandths. */
export const parseMilli = (input: string): number | null => parseDecimal(input, 3);
/** "30,17" / "4.3200" → 301700 / 43200 (1/10,000 UAH). */
export const parsePriceE4 = (input: string): number | null => parseDecimal(input, 4);

/** Splits an integer with `scale` decimals into digits; trailing zeros are dropped down to `minDecimals`. Exact, no rounding. */
function toFixedParts(value: number, scale: number, minDecimals: number) {
  const negative = value < 0;
  const abs = String(Math.abs(value)).padStart(scale + 1, "0");
  const whole = abs.slice(0, abs.length - scale);
  let frac = abs.slice(abs.length - scale);
  while (frac.length > minDecimals && frac.endsWith("0")) frac = frac.slice(0, -1);
  return { negative, whole, frac };
}

function group(whole: string, sep: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

function formatNumber(value: number, scale: number, locale: Locale, minDecimals: number): string {
  const { negative, whole, frac } = toFixedParts(value, scale, minDecimals);
  const [groupSep, decimalSep] = locale === "uk" ? [NBSP, ","] : [",", "."];
  const body = group(whole, groupSep) + (frac ? decimalSep + frac : "");
  return negative ? `−${body}` : body;
}

/** 123456 kop → "1 234,56" (uk) / "1,234.56" (en): the number only, for tables whose heading names the currency. */
export function formatAmount(kop: number, locale: Locale): string {
  return formatNumber(kop, 2, locale, 2);
}

/** 123456 kop → "1 234,56 грн" (uk) / "UAH 1,234.56" (en). Non-breaking spaces keep it on one line. */
export function formatUah(kop: number, locale: Locale): string {
  const n = formatNumber(kop, 2, locale, 2);
  return locale === "uk" ? `${n}${NBSP}грн` : `UAH${NBSP}${n}`;
}

/** Meter value or consumption: 5500 → "5,500" (uk) / "5.500" (en); always 3 decimals, like the meter. */
export function formatMilli(milli: number, locale: Locale): string {
  return formatNumber(milli, 3, locale, 3);
}

/** Consumption for reading, without trailing zeros: 258000 → "258", 5970 → "5,97" (uk). */
export function formatQuantity(milli: number, locale: Locale): string {
  return formatNumber(milli, 3, locale, 0);
}

/** Tariff: 300000 → "30,00", 301750 → "30,175"; 2 to 4 decimals. */
export function formatPriceE4(priceE4: number, locale: Locale): string {
  return formatNumber(priceE4, 4, locale, 2);
}

/**
 * A stored integer as text for an input field: "1234,567" (uk) / "1234.567" (en).
 * No thousands separators, so parseDecimal reads it back exactly.
 */
export function toInput(value: number, scale: number, locale: Locale): string {
  const { negative, whole, frac } = toFixedParts(value, scale, scale);
  return `${negative ? "-" : ""}${whole}${locale === "uk" ? "," : "."}${frac}`;
}

/** Today's date (YYYY-MM-DD) in Kyiv, where the bills are. */
export function todayInKyiv(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
