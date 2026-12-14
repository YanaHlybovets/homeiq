import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useErrorText } from "./Form.tsx";

/** Shows loading and error states for a query, and the content once it's there. */
export function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  if (query.isPending) return <p role="status">{t("state.loading")}</p>;
  if (query.isError)
    return (
      <div role="alert" className="notice notice--error">
        <p>{errorText(query.error)}</p>
        <button type="button" className="btn" onClick={() => void query.refetch()}>
          {t("state.retry")}
        </button>
      </div>
    );
  return <>{children(query.data)}</>;
}
