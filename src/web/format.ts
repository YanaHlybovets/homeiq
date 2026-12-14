// Display helpers that follow the current language.
import { useTranslation } from "react-i18next";
import { formatMilli, formatPriceE4, formatUah } from "../shared/money.ts";
import type { BillKind, FlatService, Locale, Unit } from "../shared/types.ts";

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

export function useFormat() {
  const locale = useLocale();
  const { t } = useTranslation();
  return {
    locale,
    uah: (kop: number) => formatUah(kop, locale),
    milli: (v: number) => formatMilli(v, locale),
    /** "30,17 грн за м³", kept on one line. */
    price: (e4: number, unit: Unit | null) =>
      `${formatPriceE4(e4, locale)} ${t("units.uahPer")} ${unit ? t(`units.${unit}`) : ""}`.trim().replace(/ /g, "\u00a0"),
    date: (iso: string) => formatDate(iso, locale),
    unit: (u: Unit | null) => (u ? t(`units.${u}`) : ""),
  };
}

export const today = () => new Date().toISOString().slice(0, 10);
