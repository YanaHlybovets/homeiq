// "Take a meter photo" next to a reading input. The result only pre-fills the
// input; the user checks it and saves. Photos are not stored anywhere.
import { useMutation } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { MeterReading, Zone } from "../../../shared/types.ts";
import { api, ApiRequestError } from "../../api.ts";
import { useErrorText } from "../../components/Form.tsx";
import { useFormat } from "../../format.ts";
import { shrinkPhoto } from "../../photo.ts";
import { Icon } from "../../components/Icon.tsx";

export function PhotoButton({
  meterId,
  zone,
  prevMilli,
  label,
  onRead,
}: {
  meterId: number;
  zone: Zone;
  prevMilli: number | null;
  /** What the photo is for, e.g. "Кухня, День". */
  label: string;
  onRead: (r: MeterReading) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const read = useMutation({
    mutationFn: async (file: File) => api.readMeter({ image: await shrinkPhoto(file), meter_id: meterId, zone, prev_milli: prevMilli }),
    onSuccess: (r) => {
      if (r.value_milli !== null) onRead(r);
    },
  });

  const result = read.data;
  return (
    <div className="photo">
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // the same photo can be chosen again
          if (file) read.mutate(file);
        }}
      />
      <button type="button" className="btn" onClick={() => input.current?.click()} disabled={read.isPending} aria-label={`${t("photo.take")}: ${label}`}>
        <Icon name="camera" size={18} />
        {t("photo.take")}
      </button>
      <div aria-live="polite" className="photo-status">
        {read.isPending && <p role="status">{t("photo.reading")}</p>}
        {read.isError && (
          <p className="notice notice--warn">
            {read.error instanceof ApiRequestError && (read.error.code === "ai_daily_cap" || read.error.code === "ai_unavailable") ? t(`errors.${read.error.code}`) : errorText(read.error)}
          </p>
        )}
        {result && result.value_milli === null && (
          <p className="notice notice--warn">
            {t("photo.unreadable")}
            {zone !== "single" && ` ${t("photo.zoneHint", { code: zone === "day" ? "T1" : "T2", zone: t(`zones.${zone}`).toLowerCase() })}`}
          </p>
        )}
        {result && result.value_milli !== null && (
          <p className={result.confidence === "low" ? "notice notice--warn" : "notice notice--check"}>
            <strong>{t("photo.recognised", { value: fmt.milli(result.value_milli) })}</strong>
            {result.reason ? ` ${t(`photo.reason.${result.reason}`)}` : result.confidence !== "high" ? ` ${t("photo.notSure")}` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
