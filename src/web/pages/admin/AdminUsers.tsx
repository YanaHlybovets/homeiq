import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale, User } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { FormStatus, Select, TextInput, useFieldError } from "../../components/Form.tsx";
import { Loaded } from "../../components/Query.tsx";

export function AdminUsers() {
  const { t } = useTranslation();
  const users = useQuery({ queryKey: ["users"], queryFn: api.users });
  return (
    <section aria-labelledby="users-title">
      <h2 id="users-title">{t("users.title")}</h2>
      <p>{t("users.intro")}</p>
      <Loaded query={users}>
        {(list) => (
          <ul className="card-list">
            {list.map((u) => (
              <li key={u.id}>
                <UserCard user={u} />
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      <p className="field-hint">{t("users.notListed")}</p>
    </section>
  );
}

function UserCard({ user }: { user: User }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState(user.display_name);
  const [locale, setLocale] = useState<Locale>(user.locale);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => api.updateUser(user.id, { display_name: name, locale }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["users"] });
      void qc.invalidateQueries({ queryKey: ["me"] });
      setSaved(true);
    },
  });
  const fieldError = useFieldError(save.error);
  return (
    <form
      className="card form"
      aria-label={user.email}
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        save.mutate();
      }}
    >
      <p className="row-title">{user.email}</p>
      <TextInput label={t("users.displayName")} hint={t("users.displayNameHint")} value={name} onChange={(e) => setName(e.target.value)} required error={fieldError("display_name")} />
      <Select
        label={t("users.language")}
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        options={[
          { value: "uk", label: "Українська" },
          { value: "en", label: "English" },
        ]}
      />
      <FormStatus error={save.error} success={saved ? t("common.saved") : null} />
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={save.isPending}>
          {t("common.save")}
        </button>
      </div>
    </form>
  );
}
