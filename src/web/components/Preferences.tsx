import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { FontScale, Locale, User } from "../../shared/types.ts";
import { api } from "../api.ts";
import { applyPrefs } from "../prefs.ts";

const LANGS: { value: Locale; label: string; name: string }[] = [
  { value: "uk", label: "УКР", name: "Українська" },
  { value: "en", label: "ENG", name: "English" },
];
const SIZES: { value: FontScale; label: string; key: string }[] = [
  { value: 100, label: "A", key: "prefs.size100" },
  { value: 125, label: "A+", key: "prefs.size125" },
  { value: 150, label: "A++", key: "prefs.size150" },
];

/** УКР / ENG and A / A+ / A++ in the top bar. Applied at once, then saved for this user. */
export function Preferences({ user }: { user: User }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (patch: { locale?: Locale; font_scale?: FontScale }) => api.updateMe(patch),
    onMutate: (patch) => {
      const next = { ...user, ...patch };
      applyPrefs(next);
      qc.setQueryData(["me"], next);
      return { previous: user };
    },
    onError: (_e, _p, ctx) => {
      if (ctx) {
        applyPrefs(ctx.previous);
        qc.setQueryData(["me"], ctx.previous);
      }
    },
    onSuccess: (u) => qc.setQueryData(["me"], u),
  });

  return (
    <div className="prefs">
      <div role="group" aria-label={t("prefs.language")} className="seg">
        {LANGS.map((l) => (
          <button key={l.value} type="button" lang={l.value} aria-label={`${l.label}, ${l.name}`} aria-pressed={user.locale === l.value} onClick={() => save.mutate({ locale: l.value })}>
            {l.label}
          </button>
        ))}
      </div>
      <div role="group" aria-label={t("prefs.textSize")} className="seg">
        {SIZES.map((s) => (
          <button key={s.value} type="button" aria-label={`${s.label}, ${t(s.key)}`} aria-pressed={user.font_scale === s.value} onClick={() => save.mutate({ font_scale: s.value })} className={`size-${s.value}`}>
            {s.label}
          </button>
        ))}
      </div>
      {save.isError && (
        <p role="alert" className="prefs-error">
          {t("prefs.notSaved")}
        </p>
      )}
    </div>
  );
}
