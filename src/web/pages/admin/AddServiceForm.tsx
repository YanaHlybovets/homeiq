import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CalcMethod, Unit } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { FormStatus, Select, TextInput, useFieldError } from "../../components/Form.tsx";
import { kindName, useLocale } from "../../format.ts";
import { CALC_METHODS, UNITS } from "../../../shared/constants.ts";

export function AddServiceForm({ flatId }: { flatId: number }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const qc = useQueryClient();
  const kinds = useQuery({ queryKey: ["bill-kinds"], queryFn: () => api.billKinds() });
  const [kindId, setKindId] = useState<number | null>(null);
  const [customName, setCustomName] = useState("");
  const [method, setMethod] = useState<CalcMethod | null>(null);
  const [unit, setUnit] = useState<Unit | null>(null);

  const list = kinds.data ?? [];
  const kind = list.find((k) => k.id === kindId) ?? list[0];
  const effectiveMethod = method ?? kind?.default_calc_method ?? "manual_amount";
  const effectiveUnit = effectiveMethod === "manual_amount" ? null : (unit ?? kind?.default_unit ?? "m3");

  const create = useMutation({
    mutationFn: () => api.createService({ flat_id: flatId, bill_kind_id: kind!.id, custom_name: customName, calc_method: effectiveMethod, unit: effectiveUnit }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flat-services", flatId] });
      setCustomName("");
      setMethod(null);
      setUnit(null);
    },
  });
  const fieldError = useFieldError(create.error);
  if (!kind) return null;

  return (
    <form
      className="card form"
      aria-labelledby="add-service-title"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <h3 id="add-service-title">{t("services.add")}</h3>
      <Select
        label={t("services.kind")}
        value={String(kind.id)}
        onChange={(e) => {
          setKindId(Number(e.target.value));
          setMethod(null); // follow the new kind's defaults
          setUnit(null);
        }}
        options={list.map((k) => ({ value: String(k.id), label: kindName(k, locale) }))}
      />
      <TextInput
        label={`${t("services.customName")} (${t("common.optional")})`}
        hint={t("services.customNameHint", { name: kindName(kind, locale) })}
        value={customName}
        onChange={(e) => setCustomName(e.target.value)}
        error={fieldError("custom_name")}
      />
      <Select
        label={t("services.method")}
        value={effectiveMethod}
        onChange={(e) => setMethod(e.target.value as CalcMethod)}
        options={CALC_METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))}
      />
      {effectiveMethod !== "manual_amount" && (
        <Select
          label={t("services.unit")}
          value={effectiveUnit ?? "m3"}
          onChange={(e) => setUnit(e.target.value as Unit)}
          options={UNITS.map((u) => ({ value: u, label: t(`units.${u}`) }))}
          error={fieldError("unit")}
        />
      )}
      <FormStatus error={create.error} />
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={create.isPending}>
          {t("common.add")}
        </button>
      </div>
    </form>
  );
}
