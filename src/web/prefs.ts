// Language and text size: saved per user on the server (/api/me) and remembered
// on this device, so the next visit starts in the right language and size
// before the server answers.
import type { FontScale, Locale, User } from "../shared/types.ts";
import i18n from "./i18n/index.ts";

const KEY = "homeiq.prefs";

export function applyPrefs(p: { locale: Locale; font_scale: FontScale }): void {
  if (i18n.language !== p.locale) void i18n.changeLanguage(p.locale);
  document.documentElement.lang = p.locale;
  document.documentElement.style.setProperty("--font-scale", String(p.font_scale / 100));
  try {
    localStorage.setItem(KEY, JSON.stringify({ locale: p.locale, font_scale: p.font_scale }));
  } catch {
    // Private mode etc.: the server copy is enough.
  }
}

/** Called once before the first render. */
export function applyStoredPrefs(): void {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const p = JSON.parse(raw) as Partial<User>;
    if ((p.locale === "uk" || p.locale === "en") && [100, 125, 150].includes(p.font_scale as number)) applyPrefs(p as User);
  } catch {
    // Ignore a broken stored value.
  }
}
