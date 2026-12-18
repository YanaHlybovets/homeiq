import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { Flat } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Loaded } from "../components/Query.tsx";
import { SetupGuide } from "./SetupGuide.tsx";

export function FlatList({ flats }: { flats: Flat[] }) {
  const { t } = useTranslation();
  return (
    <ul className="card-list">
      {flats.map((f) => (
        <li key={f.id} className="card">
          <h2>{f.name}</h2>
          {f.address && <p>{f.address}</p>}
          <div className="actions">
            <Link className="btn btn--primary" to={`/flats/${f.id}`}>
              {t("overview.open")}
            </Link>
            <Link className="btn" to={`/admin/flats/${f.id}`}>
              {t("overview.setupFlat")}
            </Link>
          </div>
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
      <h1>{t("flats.title")}</h1>
      <Loaded query={flats}>{(list) => (list.length === 0 ? <SetupGuide /> : <FlatList flats={list} />)}</Loaded>
    </>
  );
}
