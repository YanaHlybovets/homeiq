import { useEffect, useId, useRef, useState } from "react";
import { m } from "motion/react";
import { useTranslation } from "react-i18next";
import type { FontScale, Locale } from "../../shared/types.ts";
import { setPrefs, usePrefs } from "../prefs.ts";

const LANGS: { value: Locale; label: string; name: string }[] = [
  { value: "uk", label: "УКР", name: "Українська" },
  { value: "en", label: "ENG", name: "English" },
];
const SIZES: { value: FontScale; label: string; key: string }[] = [
  { value: 100, label: "A", key: "prefs.size100" },
  { value: 125, label: "A+", key: "prefs.size125" },
  { value: 150, label: "A++", key: "prefs.size150" },
];

/**
 * УКР / ENG and A / A+ / A++ in the top bar, remembered on this device.
 * On phones the text size folds into an "Aa" button, so the bar keeps room for the name.
 */
export function Preferences() {
  const { t } = useTranslation();
  const prefs = usePrefs();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const langPill = useId();
  const sizePill = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div className="prefs" ref={root}>
      <div role="group" aria-label={t("prefs.language")} className="seg">
        {LANGS.map((l) => (
          <button key={l.value} type="button" lang={l.value} aria-label={`${l.label}, ${l.name}`} aria-pressed={prefs.locale === l.value} onClick={() => setPrefs({ locale: l.value })}>
            {prefs.locale === l.value && <m.span layoutId={langPill} className="pill" aria-hidden="true" />}
            <span className="seg-label">{l.label}</span>
          </button>
        ))}
      </div>
      <button type="button" className="btn prefs-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">Aa</span>
        <span className="visually-hidden">{t("prefs.textSize")}</span>
      </button>
      <div id={panelId} className="prefs-size" data-open={open || undefined}>
        <p className="prefs-size-title">{t("prefs.textSize")}</p>
        <div role="group" aria-label={t("prefs.textSize")} className="seg">
          {SIZES.map((s) => (
            <button key={s.value} type="button" aria-label={`${s.label}, ${t(s.key)}`} aria-pressed={prefs.font_scale === s.value} onClick={() => setPrefs({ font_scale: s.value })} className={`size-${s.value}`}>
              {prefs.font_scale === s.value && <m.span layoutId={sizePill} className="pill" aria-hidden="true" />}
              <span className="seg-label">{s.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
