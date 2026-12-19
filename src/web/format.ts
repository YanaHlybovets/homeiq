// Display helpers that follow the current language.
import { useTranslation } from "react-i18next";
import { formatAmount, formatMilli, formatPriceE4, formatQuantity, formatUah } from "../shared/money.ts";
import type { BillKind, Entry, FlatService, Locale, Unit, Zone } from "../shared/types.ts";

export function useLocale(): Locale {
  const { i18n } = useTranslation();
  return i18n.language === "en" ? "en" : "uk";
}

/** 2026-12-03 → 03.12.2026 (uk) / 3 Dec 2026 (en). Dates are plain calendar dates, no time zone. */
export function formatDate(iso: string, locale: Locale): string {
  const [y, m, d] = iso.split("-");
  if (locale === "uk") return `${d}.${m}.${y}`;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(d)} ${months[Number(m) - 1]} ${y}`;
}

export const kindName = (k: Pick<BillKind, "name_uk" | "name_en">, locale: Locale) => (locale === "uk" ? k.name_uk : k.name_en);

/** A service's own name, or its bill kind's name in the current language. */
export const serviceName = (s: FlatService, locale: Locale) =>
  s.custom_name ?? (locale === "uk" ? s.bill_kind_name_uk : s.bill_kind_name_en);

export const serviceNameOfEntry = (e: Entry, locale: Locale) => e.custom_name ?? (locale === "uk" ? e.service_name_uk : e.service_name_en);

export function useFormat() {
  const locale = useLocale();
  const { t } = useTranslation();
  return {
    locale,
    uah: (kop: number) => formatUah(kop, locale),
    /** Amount without the currency, for table cells under a "…, грн" heading. */
    amount: (kop: number) => formatAmount(kop, locale),
    milli: (v: number) => formatMilli(v, locale),
    /** A meter value or consumption for reading: "23 283", "5,97". */
    qty: (v: number) => formatQuantity(v, locale),
    /** "30,17 грн за м³": the number never splits from its currency; the rest may wrap on narrow screens. */
    price: (e4: number, unit: Unit | null) => {
      const [currency, ...per] = t("units.uahPer").split(" ");
      const amount = locale === "uk" ? `${formatPriceE4(e4, locale)}\u00a0${currency}` : `${currency}\u00a0${formatPriceE4(e4, locale)}`;
      return [amount, ...per, unit ? t(`units.${unit}`) : ""].join(" ").trim();
    },
    date: (iso: string) => formatDate(iso, locale),
    /** "8 листопада" / "8 November": a day in a sentence. */
    dayMonth: (iso: string) =>
      new Intl.DateTimeFormat(locale === "uk" ? "uk-UA" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)),
    unit: (u: Unit | null) => (u ? t(`units.${u}`) : ""),
    /** "5,5 м³" or "День 150 · Ніч 60 кВт·год" (all meters added up); "—" for amounts typed in. */
    consumption: (e: Entry) => {
      if (e.readings.length === 0) return "—";
      const byZone = new Map<Zone, number>();
      for (const r of e.readings) byZone.set(r.zone, (byZone.get(r.zone) ?? 0) + r.consumption_milli);
      const unit = e.unit ? t(`units.${e.unit}`) : "";
      if (byZone.size === 1 && byZone.has("single")) return `${formatQuantity(byZone.get("single")!, locale)}\u00a0${unit}`;
      return `${[...byZone].map(([z, v]) => `${t(`zones.${z}`)} ${formatQuantity(v, locale)}`).join(" · ")}\u00a0${unit}`;
    },
  };
}

/** Today's date on this device, YYYY-MM-DD (not UTC: after midnight in Kyiv it's already tomorrow). */
export function today(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "2026-12" → "грудень 2026" / "December 2026". */
export function formatMonth(period: string, locale: Locale): string {
  const [y, m] = period.split("-").map(Number);
  const name = new Intl.DateTimeFormat(locale === "uk" ? "uk-UA" : "en-GB", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y!, m! - 1, 1)));
  return `${name} ${y}`;
}
