import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { Flat } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Icon } from "../components/Icon.tsx";
import { Loaded } from "../components/Query.tsx";
import { SetupGuide } from "./SetupGuide.tsx";

export function FlatList({ flats }: { flats: Flat[] }) {
  return (
    <ul className="ledger">
      {flats.map((f) => (
        <li key={f.id}>
          <Link className="ledger-row" to={`/flats/${f.id}`}>
            <span className="ledger-name">
              {f.name}
              {f.address && <span className="ledger-sub">{f.address}</span>}
            </span>
            <span />
            <Icon name="chevronRight" className="ledger-chevron" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Flats() {
  const { t } = useTranslation();
  const flats = useQuery({ queryKey: ["flats"], queryFn: () => api.flats() });
  return (
    <>
      <div className="page-head">
        <h1>{t("flats.title")}</h1>
        <Link className="btn" to="/admin/flats?new=1">
          <Icon name="plus" size={18} />
          {t("flatForm.addButton")}
        </Link>
      </div>
      <Loaded query={flats}>{(list) => (list.length === 0 ? <SetupGuide /> : <FlatList flats={list} />)}</Loaded>
    </>
  );
}
