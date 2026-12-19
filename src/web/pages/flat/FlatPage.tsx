import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import type { Entry, FlatService } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { FlatCharts } from "../../charts/lazy.tsx";
import { Select } from "../../components/Form.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Loaded } from "../../components/Query.tsx";
import { formatMonth, serviceName, serviceNameOfEntry, today, useFormat, useLocale } from "../../format.ts";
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
      <Link to="/flats" className="back-link">
        <Icon name="chevronLeft" size={18} />
        {t("flats.title")}
      </Link>
      <Loaded query={flat}>
        {(f) => (
          <header className="page-head">
            <div>
              <h1>{f.name}</h1>
              {f.address && <p className="row-sub">{f.address}</p>}
            </div>
            <Link className="btn btn--quiet flat-setup" to={`/admin/flats/${f.id}`}>
              <Icon name="settings" size={18} />
              {t("flat.setup")}
            </Link>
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
  const unpaid = entries.filter((e) => !e.is_paid).length;
  const visible = services.filter((s) => s.is_visible);

  return (
    <section aria-labelledby="month-title">
      <div className="section-head">
        <h2 id="month-title">{t("flat.thisMonth", { month: formatMonth(period, locale) })}</h2>
      </div>
      <p className="month-total">
        <span className="muted">{t("flat.monthTotal")}</span>
        <strong>{fmt.uah(total)}</strong>
        {entries.length > 0 &&
          (unpaid ? (
            <span className="status status--bad">
              <Icon name="clock" />
              {t("overview.toPay", { count: unpaid })}
            </span>
          ) : (
            <span className="status status--ok">
              <Icon name="check" />
              {t("overview.allPaidShort")}
            </span>
          ))}
      </p>
      {visible.length === 0 && (
        <p className="notice">
          {t("flat.noServices")} <Link to={`/admin/flats/${flatId}`}>{t("flat.setup")}</Link>
        </p>
      )}
      <ul className="bills">
        {visible.map((s) => {
          const name = serviceName(s, locale);
          const latest = entries.find((e) => e.flat_service_id === s.id); // newest first
          const addLabel = s.calc_method === "manual_amount" ? t("flat.addAmount") : t("flat.addReading");
          return (
            <li key={s.id} className={latest ? "bill" : "bill bill--empty"}>
              <div className="bill-what">
                <h3>{name}</h3>
                <p>{latest ? [fmt.date(latest.checked_on), latest.readings.length > 0 ? fmt.consumption(latest) : null].filter(Boolean).join(" · ") : t("flat.noEntryYet")}</p>
              </div>
              <div className="bill-money">
                {latest && (
                  <>
                    <span className="bill-amount">{fmt.uah(latest.amount_kop)}</span>
                    <PaidStatus entry={latest} />
                  </>
                )}
              </div>
              <div className="bill-actions">
                {/* The month's job first: pay what is unpaid, or enter the reading if there is none yet. */}
                {latest && !latest.is_paid && <PaidButton entry={latest} />}
                {latest ? (
                  // Already entered this month: another entry is rare, so just a small "+" (named for screen readers and on hover).
                  <button type="button" className="btn btn--quiet btn--icon" onClick={() => onOpen({ service: s })} aria-label={`${addLabel}: ${name}`} title={addLabel}>
                    <Icon name="plus" size={20} />
                  </button>
                ) : (
                  <button type="button" className="btn btn--primary" onClick={() => onOpen({ service: s })} aria-label={`${addLabel}: ${name}`}>
                    <Icon name="plus" size={18} />
                    {addLabel}
                  </button>
                )}
                {latest && (
                  <button type="button" className="btn btn--quiet" onClick={() => onOpen({ service: s, entry: latest })} aria-label={`${t("common.edit")}: ${name}, ${fmt.date(latest.checked_on)}`}>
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
          // This month is already shown above, with its actions.
          const thisPeriod = today().slice(0, 7);
          const shown = (serviceId ? list.filter((e) => e.flat_service_id === serviceId) : list).filter((e) => e.period !== thisPeriod);
          if (shown.length === 0) return <p className="panel">{t("flat.noHistory")}</p>;
          // Newest first, grouped by month with the month's total.
          const months = [...new Set(shown.map((e) => e.period))];
          return months.map((period) => {
            const rows = shown.filter((e) => e.period === period);
            const label = formatMonth(period, locale);
            return (
              <div key={period} className="history-month">
                <h3 className="month-label">
                  <span>{label.charAt(0).toUpperCase() + label.slice(1)}</span>
                  <span className="muted">{fmt.uah(rows.reduce((a, e) => a + e.amount_kop, 0))}</span>
                </h3>
                <ul className="bills">
                  {rows.map((e) => {
                    const service = services.find((s) => s.id === e.flat_service_id);
                    const name = serviceNameOfEntry(e, locale);
                    return (
                      <li key={e.id} className="bill">
                        <div className="bill-what">
                          <p className="bill-name">{name}</p>
                          <p>
                            {fmt.date(e.checked_on)}
                            {e.readings.length > 0 && <> · {fmt.consumption(e)}</>}
                          </p>
                        </div>
                        <div className="bill-money">
                          <span className="bill-amount">{fmt.uah(e.amount_kop)}</span>
                          <PaidStatus entry={e} />
                        </div>
                        <div className="bill-actions">
                          {!e.is_paid && <PaidButton entry={e} />}
                          {service && (
                            <button type="button" className="btn btn--quiet" onClick={() => onOpen({ service, entry: e })} aria-label={`${t("common.edit")}: ${name}, ${fmt.date(e.checked_on)}`}>
                              {t("common.edit")}
                            </button>
                          )}
                        </div>
                        {e.comment && (
                          <p className="bill-comment">
                            <Icon name="note" size={16} />
                            <span className="visually-hidden">{t("flat.comment")}: </span>
                            {e.comment}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          });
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
                <li className="year-row year-head" aria-hidden="true">
                  <span />
                  <span className="now">{year}</span>
                  <span className="before">{year - 1}</span>
                </li>
                {[
                  ...s.by_service.map((b) => ({ key: String(b.flat_service_id), label: name(b), now: b.this_year_kop, before: b.last_year_kop, total: false })),
                  { key: "total", label: t("charts.total"), now: s.by_service.reduce((a, b) => a + b.this_year_kop, 0), before: s.by_service.reduce((a, b) => a + b.last_year_kop, 0), total: true },
                ].map((r) => (
                  <li key={r.key} className={r.total ? "year-row year-row--total" : "year-row"}>
                    <span className="row-title">{r.label}</span>
                    <span className="now">
                      <span className="visually-hidden">{year}: </span>
                      {fmt.uah(r.now)}
                    </span>
                    <span className="before">
                      <span className="visually-hidden">{year - 1}: </span>
                      {fmt.uah(r.before)}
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
