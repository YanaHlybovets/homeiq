import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { User } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Loaded } from "../components/Query.tsx";
import { FlatList } from "./Flats.tsx";
import { SetupGuide } from "./SetupGuide.tsx";

export function Overview({ user }: { user: User }) {
  const { t } = useTranslation();
  const flats = useQuery({ queryKey: ["flats"], queryFn: () => api.flats() });
  return (
    <>
      <h1>{t("hello.greeting", { name: user.display_name })}</h1>
      <Loaded query={flats}>
        {(list) =>
          list.length === 0 ? (
            <SetupGuide />
          ) : (
            <>
              <p className="lead">{t("overview.comingSoon")}</p>
              <h2>{t("overview.yourFlats")}</h2>
              <FlatList flats={list} />
            </>
          )
        }
      </Loaded>
    </>
  );
}
