// Add or edit one entry. Metered bills: one input per meter and zone, the
// previous reading next to it, and a live calculation the user can follow.
// Manual bills: the amount from the bill. The server recalculates on save.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { lineAmountKop, type Zone } from "../../../shared/calc.ts";
import { formatPriceE4, parseAmountKop, parseMilli, toInput } from "../../../shared/money.ts";
import type { Entry, FlatService, PreviousValues, Recalculated } from "../../../shared/types.ts";
import { api, ApiRequestError } from "../../api.ts";
import { Checkbox, DateInput, DecimalInput, FormStatus, TextArea } from "../../components/Form.tsx";
import { serviceName, today, useFormat, useLocale } from "../../format.ts";
import { PhotoButton } from "./PhotoButton.tsx";

export interface SavedResult {
  message: string;
  recalculated: Recalculated[];
}

/** Modal dialog (bottom sheet on phones). Escape or "Cancel" closes it. */
export function EntryDialog(props: { service: FlatService; entry?: Entry; onClose: () => void; onSaved: (r: SavedResult) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    const close = () => props.onClose();
    d.addEventListener("close", close);
    return () => d.removeEventListener("close", close);
  }, [props]);
  const { t } = useTranslation();
  const locale = useLocale();
  const name = serviceName(props.service, locale);
  const title = props.entry ? t("entry.editTitle", { name }) : t("entry.newTitle", { name });
  return (
    <dialog ref={ref} className="sheet" aria-labelledby="entry-title">
      <div className="sheet-head">
        <h2 id="entry-title">{title}</h2>
        <button type="button" className="btn" onClick={() => ref.current?.close()}>
          {t("entry.close")}
        </button>
      </div>
      <EntryForm {...props} close={() => ref.current?.close()} />
    </dialog>
  );
}

const key = (meterId: number, zone: Zone) => `${meterId}:${zone}`;

function EntryForm({ service, entry, onSaved, close }: { service: FlatService; entry?: Entry; onSaved: (r: SavedResult) => void; close: () => void }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const qc = useQueryClient();
  const metered = service.calc_method !== "manual_amount";

  const [date, setDate] = useState(entry?.checked_on ?? today());
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries((entry?.readings ?? []).map((r) => [key(r.meter_id, r.zone), toInput(r.value_milli, 3, fmt.locale)])),
  );
  const [amount, setAmount] = useState(entry && !metered ? toInput(entry.amount_kop, 2, fmt.locale) : "");
  const [comment, setComment] = useState(entry?.comment ?? "");
  const [isPaid, setIsPaid] = useState(entry?.is_paid ?? false);
  const [paidOn, setPaidOn] = useState(entry?.paid_on ?? today());
  const [numberErrors, setNumberErrors] = useState<Set<string>>(new Set());
  /** Values that came from a photo, by input; saved with source "photo_ai" if still unchanged. */
  const [fromPhoto, setFromPhoto] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const prev = useQuery({
    queryKey: ["previous", service.id, date, entry?.id],
    queryFn: () => api.previous(service.id, date, entry?.id),
    enabled: metered && validDate,
  });

  const done = (message: string, recalculated: Recalculated[]) => {
    void qc.invalidateQueries({ queryKey: ["entries", service.flat_id] });
    void qc.invalidateQueries({ queryKey: ["flat-services", service.flat_id] });
    void qc.invalidateQueries({ queryKey: ["previous", service.id] });
    void qc.invalidateQueries({ queryKey: ["stats"] });
    onSaved({ message, recalculated });
    close();
  };

  const save = useMutation({
    mutationFn: async () => {
      const common = { checked_on: date, comment, is_paid: isPaid, paid_on: isPaid ? paidOn : null };
      if (!metered) {
        const amountKop = parseAmountKop(amount)!;
        return entry ? api.updateEntry(entry.id, { ...common, amount_kop: amountKop }) : api.createEntry({ flat_service_id: service.id, ...common, amount_kop: amountKop });
      }
      const readings = prev.data!.meters.flatMap((m) =>
        m.zones.map((z) => {
          const k = key(m.id, z.zone);
          const typed = values[k] ?? "";
          return { meter_id: m.id, zone: z.zone, value_milli: parseMilli(typed)!, source: fromPhoto[k] === typed ? ("photo_ai" as const) : ("manual" as const) };
        }),
      );
      return entry ? api.updateEntry(entry.id, { ...common, readings }) : api.createEntry({ flat_service_id: service.id, ...common, readings });
    },
    onSuccess: (r) => done(t("entry.saved"), r.recalculated),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteEntry(entry!.id),
    onSuccess: (r) => done(t("entry.deleted"), r.recalculated),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const bad = new Set<string>();
    if (metered) {
      for (const m of prev.data?.meters ?? []) for (const z of m.zones) if (parseMilli(values[key(m.id, z.zone)] ?? "") === null) bad.add(key(m.id, z.zone));
    } else if (parseAmountKop(amount) === null) bad.add("amount");
    setNumberErrors(bad);
    if (bad.size === 0) save.mutate();
  };

  const settingsLink = `/admin/flats/${service.flat_id}`;
  const canSave = !metered || (prev.isSuccess && prev.data.meters.length > 0);

  return (
    <form className="form" onSubmit={submit} noValidate>
      <DateInput label={t("entry.checkedOn")} value={date} onChange={(e) => setDate(e.target.value)} required />

      {metered && prev.isPending && validDate && <p role="status">{t("state.loading")}</p>}
      {metered && prev.isError && <FormStatus error={prev.error} />}
      {metered && prev.isSuccess && prev.data.meters.length === 0 && (
        <p className="notice notice--warn">
          {t("entry.noMeters")} <Link to={settingsLink}>{t("entry.openSettings")}</Link>
        </p>
      )}
      {metered &&
        prev.isSuccess &&
        prev.data.meters.map((m) => (
          <fieldset key={m.id} className="meter-block">
            <legend>{m.label}</legend>
            {m.zones.map((z) => {
              const k = key(m.id, z.zone);
              const prevText =
                z.prev_milli === null
                  ? t("entry.noPrevious")
                  : z.prev_date
                    ? t("entry.previous", { value: fmt.milli(z.prev_milli), unit: fmt.unit(prev.data.unit), date: fmt.date(z.prev_date) })
                    : t("entry.previousInitial", { value: fmt.milli(z.prev_milli), unit: fmt.unit(prev.data.unit) });
              const label = z.zone === "single" ? t("entry.reading", { unit: fmt.unit(prev.data.unit) }) : t("entry.readingZone", { zone: t(`zones.${z.zone}`), unit: fmt.unit(prev.data.unit) });
              return (
                <div key={k} className={fromPhoto[k] !== undefined && fromPhoto[k] === values[k] ? "reading reading--photo" : "reading"}>
                  <DecimalInput
                    label={label}
                    hint={prevText}
                    value={values[k] ?? ""}
                    onChange={(e) => setValues({ ...values, [k]: e.target.value })}
                    required
                    error={numberErrors.has(k) ? t("issues.number") : serverIssue(save.error, m.id, z.zone, t, fmt)}
                  />
                  <PhotoButton
                    meterId={m.id}
                    zone={z.zone}
                    prevMilli={z.prev_milli}
                    label={z.zone === "single" ? m.label : `${m.label}, ${t(`zones.${z.zone}`)}`}
                    onRead={(r) => {
                      const text = toInput(r.value_milli!, 3, fmt.locale);
                      setValues((v) => ({ ...v, [k]: text }));
                      setFromPhoto((p) => ({ ...p, [k]: text }));
                    }}
                  />
                </div>
              );
            })}
          </fieldset>
        ))}
      {metered && prev.isSuccess && prev.data.meters.length > 0 && <Preview data={prev.data} values={values} settingsLink={settingsLink} />}

      {!metered && (
        <DecimalInput
          label={t("entry.amount")}
          hint={t("entry.amountHint")}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
          error={numberErrors.has("amount") ? t("issues.number") : null}
        />
      )}

      <TextArea label={`${t("entry.comment")} (${t("common.optional")})`} value={comment} onChange={(e) => setComment(e.target.value)} />
      <Checkbox
        label={t("entry.paid")}
        checked={isPaid}
        onChange={(e) => {
          setIsPaid(e.target.checked);
          if (e.target.checked && !paidOn) setPaidOn(today());
        }}
      />
      {isPaid && <DateInput label={t("entry.paidOn")} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}

      <SaveError error={save.error} />
      <div className="actions">
        <button type="submit" className="btn btn--primary btn--big" disabled={save.isPending || !canSave}>
          {t("common.save")}
        </button>
        <button type="button" className="btn btn--big" onClick={close}>
          {t("common.cancel")}
        </button>
      </div>

      {entry && (
        <div className="danger-zone">
          {confirmDelete ? (
            <div className="confirm" role="group" aria-label={t("entry.deleteConfirm")}>
              <span>{t("entry.deleteConfirm")}</span>
              <button type="button" className="btn btn--danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
                {t("common.confirmDelete")}
              </button>
              <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                {t("common.cancel")}
              </button>
              <FormStatus error={remove.error} />
            </div>
          ) : (
            <button type="button" className="btn" onClick={() => setConfirmDelete(true)}>
              {t("common.delete")}
            </button>
          )}
        </div>
      )}
    </form>
  );
}

/** "5,500 м³ × 30,00 грн = 165,00 грн" per meter and zone, and the total; read out as it changes. */
function Preview({ data, values, settingsLink }: { data: PreviousValues; values: Record<string, string>; settingsLink: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const lines: string[] = [];
  const problems: React.ReactNode[] = [];
  let total = 0;
  let complete = true;

  for (const [zone, price] of Object.entries(data.prices) as [Zone, number | null][]) {
    if (price === null)
      problems.push(
        <p key={`t-${zone}`} className="notice notice--warn">
          {zone === "single" ? t("entry.noTariff") : t("entry.noTariffZone", { zone: t(`zones.${zone}`) })} <Link to={settingsLink}>{t("entry.openSettings")}</Link>
        </p>,
      );
  }
  for (const m of data.meters) {
    for (const z of m.zones) {
      const value = parseMilli(values[key(m.id, z.zone)] ?? "");
      const price = data.prices[z.zone];
      if (value === null || z.prev_milli === null || price == null) {
        complete = false;
        continue;
      }
      const consumption = value - z.prev_milli;
      if (consumption < 0) {
        complete = false;
        problems.push(
          <p key={`n-${m.id}-${z.zone}`} className="notice notice--warn">
            {m.label}
            {z.zone !== "single" ? ` (${t(`zones.${z.zone}`)})` : ""}: {t("entry.negative", { prev: fmt.milli(z.prev_milli) })}{" "}
            <Link to={settingsLink}>{t("entry.replaceMeter")}</Link>
          </p>,
        );
        continue;
      }
      const amount = lineAmountKop(consumption, price);
      total += amount;
      const label = data.meters.length > 1 || z.zone !== "single" ? `${m.label}${z.zone !== "single" ? `, ${t(`zones.${z.zone}`)}` : ""}: ` : "";
      lines.push(label + t("entry.line", { consumption: fmt.milli(consumption), unit: fmt.unit(data.unit), price: formatPriceE4(price, fmt.locale), amount: fmt.uah(amount) }));
    }
  }

  return (
    <section className="preview" aria-labelledby="preview-title">
      <h3 id="preview-title">{t("entry.calculation")}</h3>
      {problems}
      <div aria-live="polite" aria-atomic="true">
        {lines.map((l) => (
          <p key={l} className="preview-line">
            {l}
          </p>
        ))}
        {complete && lines.length > 0 ? <p className="preview-total">{t("entry.total", { amount: fmt.uah(total) })}</p> : <p className="field-hint">{t("entry.fillReadings")}</p>}
      </div>
    </section>
  );
}

/** A calculation problem the server found for this meter and zone. */
function serverIssue(error: unknown, meterId: number, zone: Zone, t: TFunction, fmt: ReturnType<typeof useFormat>): string | null {
  if (!(error instanceof ApiRequestError) || error.code !== "calculation_error") return null;
  const issues = (error.body.issues ?? []) as { code: string; meterId?: number; zone?: Zone; prevMilli?: number }[];
  const issue = issues.find((i) => i.meterId === meterId && i.zone === zone);
  if (!issue) return null;
  if (issue.code === "negative_consumption") return t("entry.negative", { prev: fmt.milli(issue.prevMilli!) });
  return t("issues.invalid");
}

/** Save errors with dates shown in the user's format. */
function SaveError({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  if (error instanceof ApiRequestError && error.code === "next_entry_negative") {
    return (
      <p className="notice notice--error" role="alert">
        {t("errors.next_entry_negative", { checked_on: fmt.date(String(error.body.checked_on)) })}
      </p>
    );
  }
  if (error instanceof ApiRequestError && error.code === "calculation_error") {
    const noTariff = ((error.body.issues ?? []) as { code: string }[]).some((i) => i.code === "no_tariff");
    return (
      <p className="notice notice--error" role="alert">
        {noTariff ? t("entry.noTariff") : t("errors.calculation_error")}
      </p>
    );
  }
  return <FormStatus error={error} />;
}
