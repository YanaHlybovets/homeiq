import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CALC_METHODS, UNITS } from "../../../shared/constants.ts";
import type { BillKind, CalcMethod, Unit } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { Checkbox, FormStatus, Select, TextInput, useFieldError } from "../../components/Form.tsx";
import { Loaded } from "../../components/Query.tsx";
import { kindName, useFormat, useLocale } from "../../format.ts";

export function AdminBillKinds() {
  const { t } = useTranslation();
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const kinds = useQuery({ queryKey: ["bill-kinds", { showArchived }], queryFn: () => api.billKinds(showArchived) });

  return (
    <section aria-labelledby="kinds-title">
      <h2 id="kinds-title">{t("kinds.title")}</h2>
      <p>{t("kinds.intro")}</p>
      <Checkbox label={t("common.showArchived")} checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
      <Loaded query={kinds}>
        {(list) => (
          <ul className="row-list">
            {list.map((k) => (
              <KindRow key={k.id} kind={k} />
            ))}
          </ul>
        )}
      </Loaded>
      {adding ? (
        <KindForm onDone={() => setAdding(false)} />
      ) : (
        <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
          + {t("kinds.add")}
        </button>
      )}
    </section>
  );
}

function KindRow({ kind }: { kind: BillKind }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const fmt = useFormat();
  const [editing, setEditing] = useState(false);
  const name = kindName(kind, locale);
  return (
    <li>
      <div className="row-main">
        <span className="row-title">{name}</span>
        {kind.archived && <span className="badge">{t("common.archived")}</span>}
        {!editing && (
          <button type="button" className="btn" onClick={() => setEditing(true)} aria-label={`${t("common.edit")}: ${name}`}>
            {t("common.edit")}
          </button>
        )}
      </div>
      <p className="row-sub">
        {t(`methods.${kind.default_calc_method}`)}
        {kind.default_unit ? ` · ${fmt.unit(kind.default_unit)}` : ""} · <span lang={locale === "uk" ? "en" : "uk"}>{locale === "uk" ? kind.name_en : kind.name_uk}</span>
      </p>
      {editing && <KindForm kind={kind} onDone={() => setEditing(false)} />}
    </li>
  );
}

/** Adds a bill kind, or edits one (the code can't change once created). */
function KindForm({ kind, onDone }: { kind?: BillKind; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [code, setCode] = useState(kind?.code ?? "");
  const [nameUk, setNameUk] = useState(kind?.name_uk ?? "");
  const [nameEn, setNameEn] = useState(kind?.name_en ?? "");
  const [method, setMethod] = useState<CalcMethod>(kind?.default_calc_method ?? "manual_amount");
  const [unit, setUnit] = useState<Unit>(kind?.default_unit ?? "m3");
  const save = useMutation({
    mutationFn: (extra: { archived?: boolean } = {}) => {
      const fields = { name_uk: nameUk, name_en: nameEn, default_calc_method: method, default_unit: method === "manual_amount" ? null : unit };
      return kind ? api.updateBillKind(kind.id, { ...fields, ...extra }) : api.createBillKind({ code, ...fields });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["bill-kinds"] });
      onDone();
    },
  });
  const fieldError = useFieldError(save.error);

  return (
    <form
      className="form subform"
      aria-label={kind ? `${t("common.edit")}: ${kind.name_uk}` : t("kinds.add")}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({});
      }}
    >
      {!kind && <h3>{t("kinds.add")}</h3>}
      {!kind && (
        <TextInput label={t("kinds.code")} hint={t("kinds.codeHint")} value={code} onChange={(e) => setCode(e.target.value)} required pattern="[a-z][a-z0-9_]{1,39}" error={fieldError("code")} />
      )}
      <TextInput label={t("kinds.nameUk")} lang="uk" value={nameUk} onChange={(e) => setNameUk(e.target.value)} required error={fieldError("name_uk")} />
      <TextInput label={t("kinds.nameEn")} lang="en" value={nameEn} onChange={(e) => setNameEn(e.target.value)} required error={fieldError("name_en")} />
      <Select label={t("kinds.defaultMethod")} value={method} onChange={(e) => setMethod(e.target.value as CalcMethod)} options={CALC_METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
      {method !== "manual_amount" && (
        <Select label={t("kinds.defaultUnit")} value={unit} onChange={(e) => setUnit(e.target.value as Unit)} options={UNITS.map((u) => ({ value: u, label: t(`units.${u}`) }))} error={fieldError("default_unit")} />
      )}
      <FormStatus error={save.error} />
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={save.isPending}>
          {t("common.save")}
        </button>
        {kind && (
          <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate({ archived: !kind.archived })}>
            {kind.archived ? t("common.unarchive") : t("common.archive")}
          </button>
        )}
        <button type="button" className="btn" onClick={onDone}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
