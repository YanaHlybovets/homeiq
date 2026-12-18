import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ZONES_BY_METHOD, type Zone } from "../../../shared/calc.ts";
import { parseMilli, toInput } from "../../../shared/money.ts";
import type { FlatService, Meter } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { DateInput, DecimalInput, FormStatus, TextInput, useFieldError } from "../../components/Form.tsx";
import { serviceName, today, useFormat, useLocale } from "../../format.ts";

const initialKey = (z: Zone) => `initial_${z}_milli` as const;
const initialLabel = { single: "meters.initial", day: "meters.initialDay", night: "meters.initialNight" } as const;

export function MetersSection({ service }: { service: FlatService }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const [adding, setAdding] = useState(false);
  const zones = ZONES_BY_METHOD[service.calc_method];
  const active = service.meters.filter((m) => m.is_active);
  const retired = service.meters.filter((m) => !m.is_active);

  return (
    <section className="subsection" aria-label={`${t("meters.title")}: ${serviceName(service, locale)}`}>
      <h4>{t("meters.title")}</h4>
      {service.meters.length === 0 && <p className="notice notice--warn">{t("meters.none")}</p>}
      <ul className="row-list">
        {[...active, ...retired].map((m) => (
          <MeterRow key={m.id} meter={m} service={service} zones={zones} />
        ))}
      </ul>
      {adding ? (
        <MeterForm service={service} mode={{ kind: "add" }} onDone={() => setAdding(false)} />
      ) : (
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          + {t("meters.add")}
        </button>
      )}
    </section>
  );
}

function MeterRow({ meter, service, zones }: { meter: Meter; service: FlatService; zones: readonly Zone[] }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [mode, setMode] = useState<"view" | "edit" | "replace">("view");
  const missingInitial = meter.is_active && zones.some((z) => meter[initialKey(z)] === null);

  return (
    <li className="meter-row">
      <div className="row-main">
        <span className="row-title">{meter.label}</span>
        <span className={meter.is_active ? "status status--ok" : "status"}>{meter.is_active ? `✓ ${t("meters.active")}` : t("meters.replaced")}</span>
      </div>
      <dl className="facts">
        {meter.serial_number && (
          <div className="fact">
            <dt>{t("meters.serial")}</dt>
            <dd>{meter.serial_number}</dd>
          </div>
        )}
        <div className="fact">
          <dt>{t("meters.installedOn")}</dt>
          <dd>{fmt.date(meter.installed_on)}</dd>
        </div>
        {zones.map((z) =>
          meter[initialKey(z)] !== null ? (
            <div className="fact" key={z}>
              <dt>{t(initialLabel[z])}</dt>
              <dd>
                {`${fmt.milli(meter[initialKey(z)]!)}\u00a0${fmt.unit(service.unit)}`}
              </dd>
            </div>
          ) : null,
        )}
      </dl>
      {missingInitial && <p className="notice notice--warn">{t("meters.needsInitial")}</p>}
      {meter.is_active && mode === "view" && (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setMode("edit")} aria-label={`${t("common.edit")}: ${meter.label}`}>
            {t("common.edit")}
          </button>
          <button type="button" className="btn" onClick={() => setMode("replace")} aria-label={`${t("meters.replace")}: ${meter.label}`}>
            {t("meters.replace")}
          </button>
        </div>
      )}
      {mode === "edit" && <MeterForm service={service} mode={{ kind: "edit", meter }} onDone={() => setMode("view")} />}
      {mode === "replace" && <MeterForm service={service} mode={{ kind: "replace", meter }} onDone={() => setMode("view")} />}
    </li>
  );
}

type Mode = { kind: "add" } | { kind: "edit"; meter: Meter } | { kind: "replace"; meter: Meter };

/** Add a meter, edit one, or create the meter that replaces one. */
function MeterForm({ service, mode, onDone }: { service: FlatService; mode: Mode; onDone: () => void }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const qc = useQueryClient();
  const zones = ZONES_BY_METHOD[service.calc_method];
  const existing = mode.kind === "edit" ? mode.meter : null;
  const locked = existing !== null && existing.reading_count > 0;

  const [label, setLabel] = useState(mode.kind === "add" ? "" : mode.meter.label);
  const [serial, setSerial] = useState(existing?.serial_number ?? "");
  const [installedOn, setInstalledOn] = useState(existing?.installed_on ?? today());
  const [initials, setInitials] = useState<Record<Zone, string>>(() => {
    const show = (v: number | null | undefined) => (v === null || v === undefined ? "" : toInput(v, 3, fmt.locale));
    return { single: show(existing?.initial_single_milli), day: show(existing?.initial_day_milli), night: show(existing?.initial_night_milli) };
  });
  const [numberErrors, setNumberErrors] = useState<Partial<Record<Zone, boolean>>>({});

  const save = useMutation({
    mutationFn: async (values: Record<string, number | null>) => {
      const common = { label, serial_number: serial, installed_on: installedOn };
      if (mode.kind === "add") return api.createMeter({ flat_service_id: service.id, ...common, ...values });
      if (mode.kind === "edit") return api.updateMeter(mode.meter.id, locked ? common : { ...common, ...values });
      return api.replaceMeter(mode.meter.id, { ...common, ...values });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flat-services", service.flat_id] });
      onDone();
    },
  });
  const fieldError = useFieldError(save.error);

  const titles = { add: t("meters.add"), edit: `${t("common.edit")}: ${label}`, replace: t("meters.replaceTitle", { label: mode.kind === "replace" ? mode.meter.label : "" }) };

  return (
    <form
      className="form subform"
      aria-label={titles[mode.kind]}
      onSubmit={(e) => {
        e.preventDefault();
        const values: Record<string, number | null> = {};
        const bad: Partial<Record<Zone, boolean>> = {};
        for (const z of zones) {
          const parsed = parseMilli(initials[z]);
          if (parsed === null) bad[z] = true;
          values[initialKey(z)] = parsed;
        }
        setNumberErrors(bad);
        if (Object.keys(bad).length === 0 || locked) save.mutate(values);
      }}
    >
      <h5>{titles[mode.kind]}</h5>
      {mode.kind === "replace" && <p className="field-hint">{t("meters.replaceHint")}</p>}
      <TextInput label={t("meters.label")} hint={t("meters.labelHint")} value={label} onChange={(e) => setLabel(e.target.value)} required error={fieldError("label")} />
      <TextInput label={`${t("meters.serial")} (${t("common.optional")})`} value={serial} onChange={(e) => setSerial(e.target.value)} error={fieldError("serial_number")} />
      <DateInput label={t("meters.installedOn")} value={installedOn} onChange={(e) => setInstalledOn(e.target.value)} required error={fieldError("installed_on")} />
      {locked && <p className="notice">{t("meters.locked")}</p>}
      {zones.map((z) => (
        <DecimalInput
          key={z}
          label={`${t(initialLabel[z])}, ${fmt.unit(service.unit)}`}
          hint={t("meters.initialHint")}
          value={initials[z]}
          onChange={(e) => setInitials({ ...initials, [z]: e.target.value })}
          disabled={locked}
          required={!locked}
          error={numberErrors[z] ? t("issues.number") : fieldError(initialKey(z))}
        />
      ))}
      <FormStatus error={save.error} />
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={save.isPending}>
          {t("common.save")}
        </button>
        <button type="button" className="btn" onClick={onDone}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
