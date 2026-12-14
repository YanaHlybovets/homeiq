import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Entry } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { FormStatus } from "../../components/Form.tsx";
import { serviceNameOfEntry, today, useFormat, useLocale } from "../../format.ts";

/** Status in words and colour (never colour alone), and one big button to flip it. */
export function PaidStatus({ entry }: { entry: Entry }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return entry.is_paid ? (
    <span className="status status--ok">{entry.paid_on ? t("paid.paidOn", { date: fmt.date(entry.paid_on) }) : t("paid.paid")}</span>
  ) : (
    <span className="status status--bad">{t("paid.unpaid")}</span>
  );
}

export function PaidButton({ entry }: { entry: Entry }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const locale = useLocale();
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => api.setPaid(entry.id, entry.is_paid ? { is_paid: false } : { is_paid: true, paid_on: today() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["entries", entry.flat_id] });
      void qc.invalidateQueries({ queryKey: ["stats"] });
    },
  });
  const what = { name: serviceNameOfEntry(entry, locale), date: fmt.date(entry.checked_on) };
  return (
    <>
      <button
        type="button"
        className={entry.is_paid ? "btn" : "btn btn--primary"}
        onClick={() => toggle.mutate()}
        disabled={toggle.isPending}
        aria-label={entry.is_paid ? t("paid.markUnpaidFor", what) : t("paid.markPaidFor", what)}
      >
        {entry.is_paid ? t("paid.markUnpaid") : t("paid.markPaid")}
      </button>
      <FormStatus error={toggle.error} />
    </>
  );
}
