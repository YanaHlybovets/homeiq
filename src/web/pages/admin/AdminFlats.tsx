import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api } from "../../api.ts";
import { Checkbox, FormStatus, TextInput, useFieldError } from "../../components/Form.tsx";
import { Loaded } from "../../components/Query.tsx";

export function AdminFlats() {
  const { t } = useTranslation();
  const [showArchived, setShowArchived] = useState(false);
  const [params] = useSearchParams();
  const [adding, setAdding] = useState(params.get("new") === "1");
  const flats = useQuery({ queryKey: ["flats", { showArchived }], queryFn: () => api.flats(showArchived) });

  return (
    <section aria-labelledby="flats-title">
      <h2 id="flats-title">{t("admin.flatsTab")}</h2>
      <Checkbox label={t("common.showArchived")} checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
      <Loaded query={flats}>
        {(list) => (
          <>
            {list.length === 0 && <p>{t("flats.none")}</p>}
            <ul className="row-list">
              {list.map((f) => (
                <li key={f.id}>
                  <Link to={`/admin/flats/${f.id}`} className="row-link">
                    <span className="row-title">{f.name}</span>
                    {f.address && <span className="row-sub">{f.address}</span>}
                    {f.archived && <span className="badge">{t("common.archived")}</span>}
                  </Link>
                </li>
              ))}
            </ul>
            {adding || list.length === 0 ? (
              <AddFlatForm onCancel={list.length > 0 ? () => setAdding(false) : undefined} />
            ) : (
              <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
                {t("flatForm.addButton")}
              </button>
            )}
          </>
        )}
      </Loaded>
    </section>
  );
}

/** Creates a flat, then opens its setup (plan 6.1: "Add flat → opens its setup"). */
function AddFlatForm({ onCancel }: { onCancel?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const create = useMutation({
    mutationFn: () => api.createFlat({ name, address }),
    onSuccess: (flat) => {
      void qc.invalidateQueries({ queryKey: ["flats"] });
      void navigate(`/admin/flats/${flat.id}`);
    },
  });
  const fieldError = useFieldError(create.error);
  return (
    <form
      className="card form"
      aria-labelledby="add-flat-title"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <h3 id="add-flat-title">{t("flatForm.addTitle")}</h3>
      <TextInput label={t("flatForm.name")} hint={t("flatForm.nameHint")} value={name} onChange={(e) => setName(e.target.value)} required error={fieldError("name")} autoFocus />
      <TextInput label={`${t("flatForm.address")} (${t("common.optional")})`} value={address} onChange={(e) => setAddress(e.target.value)} error={fieldError("address")} />
      <FormStatus error={create.error} />
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={create.isPending}>
          {t("common.add")}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            {t("common.cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
