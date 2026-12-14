import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { OverviewStats, UnpaidEntry, User } from "../../shared/types.ts";
import { api } from "../api.ts";
import { ByKindChart, MonthlyByFlatChart, YoyMoneyChart } from "../charts/lazy.tsx";
import { FormStatus, Select } from "../components/Form.tsx";
import { Loaded } from "../components/Query.tsx";
import { formatMonth, today, useFormat, useLocale } from "../format.ts";
import { SetupGuide } from "./SetupGuide.tsx";

export function Overview({ user }: { user: User }) {
  const { t } = useTranslation();
  const flats = useQuery({ queryKey: ["flats", { showArchived: true }], queryFn: () => api.flats(true) });
  return (
    <>
      <h1>{t("hello.greeting", { name: user.display_name })}</h1>
      <Loaded query={flats}>{(list) => (list.some((f) => !f.archived) ? <Dashboard allFlatIds={list.map((f) => f.id)} /> : <SetupGuide />)}</Loaded>
    </>
  );
}

function Dashboard({ allFlatIds }: { allFlatIds: number[] }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const now = today();
  const [year, setYear] = useState(Number(now.slice(0, 4)));
  const [month, setMonth] = useState(Number(now.slice(5, 7)));
  const stats = useQuery({ queryKey: ["stats", "overview", year, month], queryFn: () => api.overviewStats(year, month) });
  const years = Array.from({ length: 10 }, (_, i) => Number(now.slice(0, 4)) - i);
  const monthNames = Array.from({ length: 12 }, (_, i) => formatMonth(`2000-${String(i + 1).padStart(2, "0")}`, locale).replace(" 2000", ""));

  return (
    <>
      <div className="filters" role="group" aria-label={t("overview.period")}>
        <Select label={t("overview.month")} value={String(month)} onChange={(e) => setMonth(Number(e.target.value))} options={monthNames.map((n, i) => ({ value: String(i + 1), label: n }))} />
        <Select label={t("flat.year")} value={String(year)} onChange={(e) => setYear(Number(e.target.value))} options={years.map((y) => ({ value: String(y), label: String(y) }))} />
      </div>
      <Loaded query={stats}>{(s) => <DashboardBody s={s} year={year} allFlatIds={allFlatIds} />}</Loaded>
    </>
  );
}

function DashboardBody({ s, year, allFlatIds }: { s: OverviewStats; year: number; allFlatIds: number[] }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const locale = useLocale();
  const now = today();
  const flatsForCharts = s.flats.map((f) => ({ id: f.flat_id, name: f.name, colorIndex: allFlatIds.indexOf(f.flat_id) }));

  return (
    <>
      <ul className="tiles">
        <li className="tile">
          <span className="tile-label">{t("overview.monthTotal", { month: formatMonth(s.period, locale) })}</span>
          <span className="tile-value">{fmt.uah(s.month_total_kop)}</span>
        </li>
        <li className={s.unpaid.count ? "tile tile--bad" : "tile"}>
          <span className="tile-label">{t("overview.unpaidTotal")}</span>
          <span className="tile-value">{fmt.uah(s.unpaid.total_kop)}</span>
          <span className={s.unpaid.count ? "status status--bad" : "status status--ok"}>{s.unpaid.count ? t("overview.unpaidCount", { count: s.unpaid.count }) : t("overview.allPaid")}</span>
        </li>
        <li className="tile">
          <span className="tile-label">{t("overview.yearTotal", { year })}</span>
          <span className="tile-value">{fmt.uah(s.year_total_kop)}</span>
        </li>
      </ul>

      <section aria-labelledby="flats-title">
        <h2 id="flats-title">{t("overview.yourFlats")}</h2>
        <ul className="card-list">
          {s.flats.map((f) => (
            <li key={f.flat_id} className="card bill-card">
              <h3>{f.name}</h3>
              <p className="big-number">{fmt.uah(f.month_total_kop)}</p>
              <p>
                {f.paid_count + f.unpaid_count === 0 ? (
                  <span className="row-sub">{t("overview.noEntries")}</span>
                ) : (
                  <>
                    <span className="status status--ok">{t("flat.paidCount", { count: f.paid_count })}</span> ·{" "}
                    <span className={f.unpaid_count ? "status status--bad" : "status"}>{t("flat.unpaidCount", { count: f.unpaid_count })}</span>
                  </>
                )}
              </p>
              <div className="actions">
                <Link className="btn btn--primary" to={`/flats/${f.flat_id}`} aria-label={`${t("overview.open")}: ${f.name}`}>
                  {t("overview.open")}
                </Link>
              </div>
            </li>
          ))}
        </ul>
        <p>
          <Link className="btn" to="/admin/flats?new=1">
            {t("flatForm.addButton")}
          </Link>
        </p>
      </section>

      <section aria-labelledby="unpaid-title">
        <h2 id="unpaid-title">{t("overview.unpaidTitle")}</h2>
        {s.unpaid.entries.length === 0 ? <p className="status status--ok">{t("overview.allPaid")}</p> : (
          <ul className="unpaid-list">
            {s.unpaid.entries.map((e) => (
              <UnpaidRow key={e.id} entry={e} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="charts-title">
        <h2 id="charts-title">{t("charts.title")}</h2>
        <div className="charts">
          <MonthlyByFlatChart stats={s} flats={flatsForCharts} />
          <YoyMoneyChart title={t("charts.yoyTitle")} rows={s.yoy} year={year} currentMonth={year === Number(now.slice(0, 4)) ? Number(now.slice(5, 7)) : null} />
          <ByKindChart stats={s} year={year} />
        </div>
      </section>
    </>
  );
}

function UnpaidRow({ entry }: { entry: UnpaidEntry }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const locale = useLocale();
  const qc = useQueryClient();
  const name = entry.custom_name ?? (locale === "uk" ? entry.service_name_uk : entry.service_name_en);
  const pay = useMutation({
    mutationFn: () => api.setPaid(entry.id, { is_paid: true, paid_on: today() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["stats"] });
      void qc.invalidateQueries({ queryKey: ["entries", entry.flat_id] });
    },
  });
  return (
    <li className="unpaid-row">
      <div className="unpaid-what">
        <span className="history-date">{fmt.date(entry.checked_on)}</span>
        <span className="row-title">{entry.flat_name}</span>
        <span>{name}</span>
      </div>
      <span className="unpaid-amount">{fmt.uah(entry.amount_kop)}</span>
      <button type="button" className="btn btn--primary" onClick={() => pay.mutate()} disabled={pay.isPending} aria-label={t("paid.markPaidFor", { name: `${entry.flat_name}, ${name}`, date: fmt.date(entry.checked_on) })}>
        {t("paid.markPaid")}
      </button>
      <FormStatus error={pay.error} />
    </li>
  );
}
