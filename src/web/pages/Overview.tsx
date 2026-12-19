import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { Flat, OverviewStats, UnpaidEntry } from "../../shared/types.ts";
import { api } from "../api.ts";
import { ByKindChart, MonthlyByFlatChart, YoyMoneyChart } from "../charts/lazy.tsx";
import { FormStatus } from "../components/Form.tsx";
import { Icon } from "../components/Icon.tsx";
import { Loaded } from "../components/Query.tsx";
import { formatMonth, today, useFormat, useLocale } from "../format.ts";
import { SetupGuide } from "./SetupGuide.tsx";

export function Overview() {
  const flats = useQuery({ queryKey: ["flats", { showArchived: true }], queryFn: () => api.flats(true) });
  return <Loaded query={flats}>{(list) => (list.some((f) => !f.archived) ? <Dashboard flats={list} /> : <SetupGuide />)}</Loaded>;
}

/** Months counted from year 0, so stepping across New Year is plain arithmetic. */
const toIndex = (y: number, m: number) => y * 12 + (m - 1);
const fromIndex = (i: number) => ({ year: Math.floor(i / 12), month: (i % 12) + 1 });
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Dashboard({ flats }: { flats: Flat[] }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const now = today();
  const current = toIndex(Number(now.slice(0, 4)), Number(now.slice(5, 7)));
  const [index, setIndex] = useState(current);
  /** Which way the last move went, so the new month slides in from that side. */
  const [dir, setDir] = useState(0);
  const { year, month } = fromIndex(index);
  const period = `${year}-${String(month).padStart(2, "0")}`;
  // The previous month stays on screen (dimmed) while the next one loads, so nothing jumps.
  const stats = useQuery({ queryKey: ["stats", "overview", year, month], queryFn: () => api.overviewStats(year, month), placeholderData: keepPreviousData });
  const go = (to: number) => {
    const next = Math.min(current, to);
    setDir(Math.sign(next - index));
    setIndex(next);
  };

  return (
    <>
      <div className="page-head">
        <div className="month-switch" role="group" aria-label={t("overview.period")}>
          <button type="button" className="btn" onClick={() => go(index - 1)} aria-label={t("overview.prevMonth")}>
            <Icon name="chevronLeft" />
          </button>
          <h1 aria-live="polite">
            <AnimatePresence mode="popLayout" initial={false} custom={dir}>
              <m.span key={period} className="month-name" custom={dir} variants={slide} initial="enter" animate="center" exit="exit">
                {capitalise(formatMonth(period, locale))}
              </m.span>
            </AnimatePresence>
          </h1>
          <button type="button" className="btn" onClick={() => go(index + 1)} disabled={index >= current} aria-label={t("overview.nextMonth")}>
            <Icon name="chevronRight" />
          </button>
        </div>
        <AnimatePresence initial={false}>
          {index !== current && (
            <m.button
              key="today"
              type="button"
              className="btn to-today"
              onClick={() => go(current)}
              initial={{ opacity: 0, x: -8, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.12 } }}
            >
              <Icon name="undo" size={18} />
              {t("overview.thisMonth")}
            </m.button>
          )}
        </AnimatePresence>
      </div>
      <Loaded query={stats}>
        {(s) => (
          <div className="month-body" data-loading={stats.isPlaceholderData || undefined} aria-busy={stats.isPlaceholderData}>
            <DashboardBody s={s} year={Number(s.period.slice(0, 4))} flats={flats} />
          </div>
        )}
      </Loaded>
    </>
  );
}

/** The month name slides in from the side you moved towards, like turning a page. */
const slide = {
  enter: (d: number) => ({ x: d * 28, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (d: number) => ({ x: d * -28, opacity: 0, transition: { duration: 0.15 } }),
};

/** Scrolls to the to-pay list, moves focus there, and briefly outlines it so the eye lands on it. */
function useJumpTo() {
  const reduce = useReducedMotion();
  return (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const heading = document.getElementById(id);
    const list = heading?.closest("section")?.querySelector<HTMLElement>(".due-groups");
    if (!heading) return;
    e.preventDefault();
    heading.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    heading.focus({ preventScroll: true });
    history.replaceState(null, "", `#${id}`);
    if (list && !reduce) {
      list.animate({ boxShadow: ["0 0 0 0px rgb(13 85 70 / 0)", "0 0 0 6px rgb(13 85 70 / 0.22)", "0 0 0 0px rgb(13 85 70 / 0)"] }, { duration: 1400, delay: 450, easing: "ease-in-out" });
    }
  };
}

function DashboardBody({ s, year, flats }: { s: OverviewStats; year: number; flats: Flat[] }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const locale = useLocale();
  const now = today();
  const allFlatIds = flats.map((f) => f.id);
  const flatsForCharts = s.flats.map((f) => ({ id: f.flat_id, name: f.name, colorIndex: allFlatIds.indexOf(f.flat_id) }));
  const monthName = formatMonth(s.period, locale);
  const jump = useJumpTo();

  return (
    <>
      <section className="summary-band" aria-label={t("overview.summary")}>
        <div className={s.unpaid.count ? "summary-due" : "summary-due summary-due--clear"}>
          <p className="summary-label">{t("overview.unpaidTotal")}</p>
          <p className="summary-big">{fmt.uah(s.unpaid.total_kop)}</p>
          <p>
            {s.unpaid.count ? (
              <a className="jump" href="#unpaid-title" onClick={(e) => jump(e, "unpaid-title")}>
                {t("overview.unpaidCount", { count: s.unpaid.count })}
                <Icon name="chevronDown" size={18} />
              </a>
            ) : (
              <span className="status status--ok">
                <Icon name="check" />
                {t("overview.allPaid")}
              </span>
            )}
          </p>
        </div>
        <dl className="summary-facts">
          <div>
            <dt>{t("overview.monthTotal", { month: monthName })}</dt>
            <dd>{fmt.uah(s.month_total_kop)}</dd>
          </div>
          <div>
            <dt>{t("overview.yearTotal", { year })}</dt>
            <dd>{fmt.uah(s.year_total_kop)}</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="flats-title">
        <div className="section-head">
          <h2 id="flats-title">{t("overview.yourFlats")}</h2>
          <p className="muted">{t("overview.forMonth", { month: monthName })}</p>
        </div>
        <ul className="ledger">
          {s.flats.map((f) => {
            const address = flats.find((x) => x.id === f.flat_id)?.address;
            const total = f.paid_count + f.unpaid_count;
            return (
              <li key={f.flat_id}>
                <Link className="ledger-row" to={`/flats/${f.flat_id}`}>
                  <span className="ledger-name">
                    {f.name}
                    {address && <span className="ledger-sub">{address}</span>}
                  </span>
                  <span className="ledger-money">
                    <span className="ledger-amount">{fmt.uah(f.month_total_kop)}</span>
                    {total === 0 ? (
                      <span className="status">{t("overview.noEntries")}</span>
                    ) : f.unpaid_count ? (
                      <span className="status status--bad">
                        <Icon name="clock" />
                        {t("overview.toPay", { count: f.unpaid_count })}
                      </span>
                    ) : (
                      <span className="status status--ok">
                        <Icon name="check" />
                        {t("overview.allPaidShort")}
                      </span>
                    )}
                  </span>
                  <Icon name="chevronRight" className="ledger-chevron" />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="unpaid-title">
        <div className="section-head">
          <h2 id="unpaid-title" tabIndex={-1}>{t("overview.unpaidTitle")}</h2>
          {s.unpaid.count > 0 && <p className="muted">{t("overview.unpaidHint")}</p>}
        </div>
        {s.unpaid.entries.length === 0 ? (
          <p className="panel all-paid status status--ok">
            <Icon name="check" />
            {t("overview.allPaid")}
          </p>
        ) : (
          <div className="due-groups">
            <AnimatePresence initial={false}>
            {s.flats
              .map((f) => ({ flat: f, rows: s.unpaid.entries.filter((e) => e.flat_id === f.flat_id) }))
              .filter((g) => g.rows.length > 0)
              .map(({ flat, rows }) => (
                <m.div key={flat.flat_id} className="due-group" layout="position" exit={{ opacity: 0, transition: { duration: 0.2 } }}>
                  <h3 className="month-label">
                    <span>{flat.name}</span>
                    <span className="due-subtotal">{fmt.uah(rows.reduce((a, e) => a + e.amount_kop, 0))}</span>
                  </h3>
                  <ul className="due-list">
                    <AnimatePresence initial={false}>
                      {rows.map((e) => (
                        <UnpaidRow key={e.id} entry={e} />
                      ))}
                    </AnimatePresence>
                  </ul>
                </m.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </section>

      <section aria-labelledby="charts-title">
        <h2 id="charts-title">{t("charts.title")}</h2>
        <div className="charts">
          <MonthlyByFlatChart stats={s} flats={flatsForCharts} />
          <div className="charts charts--two">
            <YoyMoneyChart title={t("charts.yoyTitle")} rows={s.yoy} year={year} currentMonth={year === Number(now.slice(0, 4)) ? Number(now.slice(5, 7)) : null} />
            <ByKindChart stats={s} year={year} />
          </div>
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
  /** Checked in an earlier month and still unpaid. */
  const overdue = entry.checked_on.slice(0, 7) < today().slice(0, 7);
  const pay = useMutation({
    mutationFn: () => api.setPaid(entry.id, { is_paid: true, paid_on: today() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["stats"] });
      void qc.invalidateQueries({ queryKey: ["entries", entry.flat_id] });
    },
  });
  return (
    // Once paid, the row slides out and the rows below close the gap.
    <m.li className="due-row" layout="position" exit={{ opacity: 0, x: 48, transition: { duration: 0.22, ease: "easeIn" } }}>
      <div className="due-what">
        <span className="due-title">{name}</span>
        {overdue ? (
          <span className="due-sub status status--bad">
            <Icon name="clock" />
            {t("overview.overdueSince", { date: fmt.dayMonth(entry.checked_on) })}
          </span>
        ) : (
          <span className="due-sub">{fmt.date(entry.checked_on)}</span>
        )}
      </div>
      <span className="due-amount">{fmt.uah(entry.amount_kop)}</span>
      <button type="button" className="btn btn--pay" onClick={() => pay.mutate()} disabled={pay.isPending} aria-label={t("paid.markPaidFor", { name: `${entry.flat_name}, ${name}`, date: fmt.date(entry.checked_on) })}>
        <Icon name="check" size={18} />
        {t("paid.markPaid")}
      </button>
      <FormStatus error={pay.error} />
    </m.li>
  );
}
