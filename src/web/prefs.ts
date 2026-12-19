// Language and text size are remembered on this device only: the app is shared
// (one family account, no login), so one person's choice must not change anyone else's.
import { useSyncExternalStore } from "react";
import type { FontScale, Locale } from "../shared/types.ts";
import i18n from "./i18n/index.ts";

const KEY = "homeiq.prefs";
export interface Prefs {
  locale: Locale;
  font_scale: FontScale;
}
/** A / A+ / A++: a gentle step each, so A++ still fits a phone. */
const SCALE: Record<FontScale, number> = { 100: 1, 125: 1.15, 150: 1.3 };

let current: Prefs = { locale: "uk", font_scale: 100 };
const listeners = new Set<() => void>();

function apply(p: Prefs): void {
  if (i18n.language !== p.locale) void i18n.changeLanguage(p.locale);
  document.documentElement.lang = p.locale;
  document.documentElement.style.setProperty("--font-scale", String(SCALE[p.font_scale]));
}

export function setPrefs(patch: Partial<Prefs>): void {
  current = { ...current, ...patch };
  apply(current);
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private mode etc.: the choice lasts until the page is closed.
  }
  listeners.forEach((l) => l());
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
  );
}

/** Called once before the first render. */
export function applyStoredPrefs(): void {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Prefs> | null;
    if (p && (p.locale === "uk" || p.locale === "en") && [100, 125, 150].includes(p.font_scale as number)) current = p as Prefs;
  } catch {
    // Ignore a broken stored value.
  }
  apply(current);
}
