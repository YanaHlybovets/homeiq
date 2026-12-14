import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CALC_METHODS, UNITS } from "../../../shared/constants.ts";
import type { CalcMethod, FlatService, Unit } from "../../../shared/types.ts";
import { api, ApiRequestError } from "../../api.ts";
import { Checkbox, FormStatus, Select, TextArea, TextInput, useFieldError } from "../../components/Form.tsx";
import { serviceName, useFormat, useLocale } from "../../format.ts";
import { MetersSection } from "./MetersSection.tsx";
import { TariffsSection } from "./TariffsSection.tsx";

export function ServiceCard({ service }: { service: FlatService }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const fmt = useFormat();
  const [editing, setEditing] = useState(false);
  const name = serviceName(service, locale);
  const kind = locale === "uk" ? service.bill_kind_name_uk : service.bill_kind_name_en;
  const titleId = `service-${service.id}-title`;

  return (
    <article className="card service" aria-labelledby={titleId}>
      <header className="service-head">
        <div>
          <h3 id={titleId}>{name}</h3>
          <p className="row-sub">
            {service.custom_name ? `${kind} · ` : ""}
            {t(`methods.${service.calc_method}`)}
            {service.unit ? ` · ${fmt.unit(service.unit)}` : ""}
            {service.entry_count > 0 ? ` · ${t("services.entries", { count: service.entry_count })}` : ""}
          </p>
          {!service.is_visible && <span className="badge">{t("services.hidden")}</span>}
        </div>
        {!editing && (
          <button type="button" className="btn" onClick={() => setEditing(true)} aria-label={`${t("common.edit")}: ${name}`}>
            {t("common.edit")}
          </button>
        )}
      </header>
      {service.notes && !editing && <p className="service-notes">{service.notes}</p>}
      {editing && <ServiceEditForm service={service} onDone={() => setEditing(false)} />}
      {service.calc_method !== "manual_amount" && (
        <>
          <MetersSection service={service} />
          <TariffsSection service={service} />
        </>
      )}
    </article>
  );
}

function ServiceEditForm({ service, onDone }: { service: FlatService; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [customName, setCustomName] = useState(service.custom_name ?? "");
  const [method, setMethod] = useState<CalcMethod>(service.calc_method);
  const [unit, setUnit] = useState<Unit>(service.unit ?? "m3");
  const [visible, setVisible] = useState(service.is_visible);
  const [notes, setNotes] = useState(service.notes ?? "");

  const update = useMutation({
    mutationFn: (confirm: boolean) =>
      api.updateService(service.id, {
        custom_name: customName,
        calc_method: method,
        unit: method === "manual_amount" ? null : unit,
        is_visible: visible,
        notes,
        ...(confirm ? { confirm_method_change: true } : {}),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flat-services", service.flat_id] });
      onDone();
    },
  });
  const fieldError = useFieldError(update.error);
  const confirmError = update.error instanceof ApiRequestError && update.error.code === "method_change_needs_confirm" ? update.error : null;

  return (
    <form
      className="form subform"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate(false);
      }}
    >
      <TextInput label={`${t("services.customName")} (${t("common.optional")})`} value={customName} onChange={(e) => setCustomName(e.target.value)} error={fieldError("custom_name")} />
      <Select label={t("services.method")} value={method} onChange={(e) => setMethod(e.target.value as CalcMethod)} options={CALC_METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
      {method !== "manual_amount" && (
        <Select label={t("services.unit")} value={unit} onChange={(e) => setUnit(e.target.value as Unit)} options={UNITS.map((u) => ({ value: u, label: t(`units.${u}`) }))} error={fieldError("unit")} />
      )}
      <Checkbox label={t("services.visible")} checked={visible} onChange={(e) => setVisible(e.target.checked)} />
      <TextArea label={`${t("common.notes")} (${t("common.optional")})`} hint={t("services.notesHint")} value={notes} onChange={(e) => setNotes(e.target.value)} />
      {confirmError ? (
        <div className="notice notice--warn" role="alert">
          <p>{t("services.methodChangeConfirm", { count: Number(confirmError.body.entry_count) })}</p>
          <div className="actions">
            <button type="button" className="btn btn--primary" onClick={() => update.mutate(true)}>
              {t("services.methodChangeYes")}
            </button>
            <button type="button" className="btn" onClick={onDone}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <FormStatus error={update.error} />
          <div className="actions">
            <button type="submit" className="btn btn--primary" disabled={update.isPending}>
              {t("common.save")}
            </button>
            <button type="button" className="btn" onClick={onDone}>
              {t("common.cancel")}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
