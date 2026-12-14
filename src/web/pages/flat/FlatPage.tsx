import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import type { Entry, FlatService } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { Select } from "../../components/Form.tsx";
import { Loaded } from "../../components/Query.tsx";
import { formatMonth, serviceName, serviceNameOfEntry, today, useFormat, useLocale } from "../../format.ts";
import { FlatCharts } from "../../charts/lazy.tsx";
import { EntryDialog, type SavedResult } from "./EntryForm.tsx";
import { PaidButton, PaidStatus } from "./PaidButton.tsx";

type Dialog = { service: FlatService; entry?: Entry } | null;

export function FlatPage() {
  const { t } = useTranslation();
  const id = Number(useParams().id);
  const now = today();
  const year = Number(now.slice(0, 4));
  const period = now.slice(0, 7);
  const flat = useQuery({ queryKey: ["flat", id], queryFn: () => api.flat(id) });
  const services = useQuery({ queryKey: ["flat-services", id], queryFn: () => api.flatServices(id) });
  const thisYear = useQuery({ queryKey: ["entries", id, year], queryFn: () => api.entries(id, year) });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<SavedResult | null>(null);

  const open = (d: Dialog) => {
    setNotice(null);
    setDialog(d);
  };

  return (
    <>
      <Loaded query={flat}>
        {(f) => (
          <header className="flat-head">
            <h1>{f.name}</h1>
            {f.address && <p className="row-sub">{f.address}</p>}
            <p>
              <Link to={`/admin/flats/${f.id}`}>{t("flat.setup")}</Link>
            </p>
          </header>
        )}
      </Loaded>
      <SavedNotice notice={notice} />
      <Loaded query={services}>
        {(list) => (
          <Loaded query={thisYear}>
            {(entries) => (
              <>
                <MonthSection period={period} services={list} entries={entries.filter((e) => e.period === period)} onOpen={open} flatId={id} />
                <History flatId={id} currentYear={year} services={list} onOpen={open} />
                <FlatStatistics flatId={id} currentYear={year} />
              </>
            )}
          </Loaded>
        )}
      </Loaded>
      {dialog && <EntryDialog service={dialog.service} entry={dialog.entry} onClose={() => setDialog(null)} onSaved={setNotice} />}
    </>
  );
}

/** "Saved" plus the list of other entries that were recalculated (rule 6). */
function SavedNotice({ notice }: { notice: SavedResult | null }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <div aria-live="polite">
      {notice && (
        <div className="notice notice--ok">
          <p>✓ {notice.message}</p>
          {notice.recalculated.length > 0 && (
            <>
              <p>{t("entry.recalculated")}</p>
              <ul>
                {notice.recalculated.map((r) => (
                  <li key={r.entry_id}>
                    {t("entry.recalculatedLine", { date: fmt.date(r.checked_on), old: fmt.uah(r.old_amount_kop), new: fmt.uah(r.new_amount_kop) })}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function MonthSection({ period, services, entries, onOpen, flatId }: { period: string; services: FlatService[]; entries: Entry[]; onOpen: (d: Dialog) => void; flatId: number }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const fmt = useFormat();
  const total = entries.reduce((s, e) => s + e.amount_kop, 0);
  const paid = entries.filter((e) => e.is_paid).length;
  const visible = services.filter((s) => s.is_visible);

  return (
    <section aria-labelledby="month-title">
      <h2 id="month-title">{t("flat.thisMonth", { month: formatMonth(period, locale) })}</h2>
      <div className="summary card">
        <p>
          {t("flat.monthTotal")}: <strong className="big-number">{fmt.uah(total)}</strong>
        </p>
        {entries.length > 0 && (
          <p>
            <span className="status status--ok">{t("flat.paidCount", { count: paid })}</span> · <span className={entries.length - paid ? "status status--bad" : "status"}>{t("flat.unpaidCount", { count: entries.length - paid })}</span>
          </p>
        )}
      </div>
      {visible.length === 0 && (
        <p className="notice">
          {t("flat.noServices")} <Link to={`/admin/flats/${flatId}`}>{t("flat.setup")}</Link>
        </p>
      )}
      <ul className="card-list">
        {visible.map((s) => {
          const name = serviceName(s, locale);
          const latest = entries.find((e) => e.flat_service_id === s.id); // newest first
          return (
            <li key={s.id} className="card bill-card">
              <h3>{name}</h3>
              {latest ? (
                <>
                  <p className="big-number">{fmt.uah(latest.amount_kop)}</p>
                  <p className="row-sub">
                    {fmt.date(latest.checked_on)}
                    {latest.readings.length > 0 && ` · ${fmt.consumption(latest)}`}
                  </p>
                  <p>
                    <PaidStatus entry={latest} />
                  </p>
                </>
              ) : (
                <p className="row-sub">{t("flat.noEntryYet")}</p>
              )}
              <div className="actions">
                <button type="button" className="btn btn--primary" onClick={() => onOpen({ service: s })} aria-label={t("flat.addFor", { name })}>
                  + {t("flat.add")}
                </button>
                {latest && (
                  <button type="button" className="btn" onClick={() => onOpen({ service: s, entry: latest })} aria-label={`${t("common.edit")}: ${name}, ${fmt.date(latest.checked_on)}`}>
                    {t("common.edit")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function History({ flatId, currentYear, services, onOpen }: { flatId: number; currentYear: number; services: FlatService[]; onOpen: (d: Dialog) => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const fmt = useFormat();
  const [year, setYear] = useState(currentYear);
  const [serviceId, setServiceId] = useState(0);
  const entries = useQuery({ queryKey: ["entries", flatId, year], queryFn: () => api.entries(flatId, year) });
  const years = Array.from({ length: 10 }, (_, i) => currentYear - i);

  return (
    <section aria-labelledby="history-title">
      <h2 id="history-title">{t("flat.history")}</h2>
      <div className="filters">
        <Select label={t("flat.year")} value={String(year)} onChange={(e) => setYear(Number(e.target.value))} options={years.map((y) => ({ value: String(y), label: String(y) }))} />
        <Select
          label={t("flat.bill")}
          value={String(serviceId)}
          onChange={(e) => setServiceId(Number(e.target.value))}
          options={[{ value: "0", label: t("flat.allBills") }, ...services.map((s) => ({ value: String(s.id), label: serviceName(s, locale) }))]}
        />
      </div>
      <Loaded query={entries}>
        {(list) => {
          const shown = serviceId ? list.filter((e) => e.flat_service_id === serviceId) : list;
          if (shown.length === 0) return <p>{t("flat.noHistory")}</p>;
          return (
            <ul className="history">
              {shown.map((e) => {
                const service = services.find((s) => s.id === e.flat_service_id)!;
                const name = serviceNameOfEntry(e, locale);
                return (
                  <li key={e.id} className="history-row">
                    <div className="history-main">
                      <span className="history-date">{fmt.date(e.checked_on)}</span>
                      <span className="row-title">{name}</span>
                    </div>
                    <dl className="history-facts">
                      <div>
                        <dt>{t("flat.consumption")}</dt>
                        <dd>{fmt.consumption(e)}</dd>
                      </div>
                      <div>
                        <dt>{t("flat.amount")}</dt>
                        <dd className="amount">{fmt.uah(e.amount_kop)}</dd>
                      </div>
                      <div>
                        <dt>{t("flat.status")}</dt>
                        <dd>
                          <PaidStatus entry={e} />
                        </dd>
                      </div>
                    </dl>
                    {e.comment && (
                      <p className="history-comment">
                        <span aria-hidden="true">💬 </span>
                        <span className="visually-hidden">{t("flat.comment")}: </span>
                        {e.comment}
                      </p>
                    )}
                    <div className="actions">
                      <PaidButton entry={e} />
                      {service && (
                        <button type="button" className="btn" onClick={() => onOpen({ service, entry: e })} aria-label={`${t("common.edit")}: ${name}, ${fmt.date(e.checked_on)}`}>
                          {t("common.edit")}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          );
        }}
      </Loaded>
    </section>
  );
}

function FlatStatistics({ flatId, currentYear }: { flatId: number; currentYear: number }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const fmt = useFormat();
  const [year, setYear] = useState(currentYear);
  const stats = useQuery({ queryKey: ["stats", "flat", flatId, year], queryFn: () => api.flatStats(flatId, year) });
  const now = today();
  const name = (s: { name_uk: string; name_en: string; custom_name: string | null }) => s.custom_name ?? (locale === "uk" ? s.name_uk : s.name_en);
  return (
    <section aria-labelledby="flat-stats-title">
      <h2 id="flat-stats-title">{t("charts.flatTitle")}</h2>
      <div className="filters">
        <Select label={t("flat.year")} value={String(year)} onChange={(e) => setYear(Number(e.target.value))} options={Array.from({ length: 10 }, (_, i) => currentYear - i).map((y) => ({ value: String(y), label: String(y) }))} />
      </div>
      <Loaded query={stats}>
        {(s) => (
          <div className="charts">
            <figure className="card chart">
              <figcaption className="chart-title">{t("charts.byServiceTitle", { year })}</figcaption>
              <ul className="year-list">
                {[...s.by_service.map((b) => ({ key: String(b.flat_service_id), label: name(b), now: b.this_year_kop, before: b.last_year_kop, total: false })),
                  { key: "total", label: t("charts.total"), now: s.by_service.reduce((a, b) => a + b.this_year_kop, 0), before: s.by_service.reduce((a, b) => a + b.last_year_kop, 0), total: true }].map((r) => (
                  <li key={r.key} className={r.total ? "year-row year-row--total" : "year-row"}>
                    <span className="row-title">{r.label}</span>
                    <span>
                      {year}: <strong>{fmt.uah(r.now)}</strong>
                    </span>
                    <span className="row-sub">
                      {year - 1}: {fmt.uah(r.before)}
                    </span>
                  </li>
                ))}
              </ul>
            </figure>
            <FlatCharts stats={s} currentMonth={year === Number(now.slice(0, 4)) ? Number(now.slice(5, 7)) : null} names={name} />
          </div>
        )}
      </Loaded>
    </section>
  );
}
