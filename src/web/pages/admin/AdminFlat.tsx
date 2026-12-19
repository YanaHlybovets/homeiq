import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import type { Flat } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { FormStatus, TextArea, TextInput, useFieldError } from "../../components/Form.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Loaded } from "../../components/Query.tsx";
import { AddServiceForm } from "./AddServiceForm.tsx";
import { ServiceCard } from "./ServiceCard.tsx";

export function AdminFlat() {
  const { t } = useTranslation();
  const id = Number(useParams().id);
  const flat = useQuery({ queryKey: ["flat", id], queryFn: () => api.flat(id) });
  const services = useQuery({ queryKey: ["flat-services", id], queryFn: () => api.flatServices(id) });

  return (
    <>
      <Link to="/admin/flats" className="back-link">
        <Icon name="chevronLeft" size={18} />
        {t("admin.flatsTab")}
      </Link>
      <Loaded query={flat}>{(f) => <FlatDetails flat={f} />}</Loaded>
      <section aria-labelledby="services-title">
        <h2 id="services-title">{t("services.title")}</h2>
        <Loaded query={services}>
          {(list) => (
            <>
              {list.length === 0 && <p>{t("services.none")}</p>}
              <ul className="card-list card-list--wide">
                {list.map((s) => (
                  <li key={s.id}>
                    <ServiceCard service={s} />
                  </li>
                ))}
              </ul>
              <AddServiceForm flatId={id} />
            </>
          )}
        </Loaded>
      </section>
    </>
  );
}

function FlatDetails({ flat }: { flat: Flat }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState(flat.name);
  const [address, setAddress] = useState(flat.address ?? "");
  const [notes, setNotes] = useState(flat.notes ?? "");
  const [saved, setSaved] = useState(false);
  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateFlat>[1]) => api.updateFlat(flat.id, patch),
    onSuccess: (f) => {
      qc.setQueryData(["flat", flat.id], f);
      void qc.invalidateQueries({ queryKey: ["flats"] });
      setSaved(true);
    },
  });
  const fieldError = useFieldError(update.error);

  return (
    <section aria-labelledby="flat-title">
      <h2 id="flat-title">{flat.name}</h2>
      {flat.archived && <p className="notice">{t("flatForm.archivedNotice")}</p>}
      <form
        className="card form"
        aria-label={t("flatForm.details")}
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(false);
          update.mutate({ name, address, notes });
        }}
      >
        <TextInput label={t("flatForm.name")} value={name} onChange={(e) => setName(e.target.value)} required error={fieldError("name")} />
        <TextInput label={`${t("flatForm.address")} (${t("common.optional")})`} value={address} onChange={(e) => setAddress(e.target.value)} error={fieldError("address")} />
        <TextArea label={`${t("common.notes")} (${t("common.optional")})`} value={notes} onChange={(e) => setNotes(e.target.value)} error={fieldError("notes")} />
        <FormStatus error={update.error} success={saved ? t("common.saved") : null} />
        <div className="actions">
          <button type="submit" className="btn btn--primary" disabled={update.isPending}>
            {t("common.save")}
          </button>
          <button type="button" className="btn" disabled={update.isPending} onClick={() => update.mutate({ archived: !flat.archived })}>
            {flat.archived ? t("common.unarchive") : t("common.archive")}
          </button>
        </div>
      </form>
    </section>
  );
}
