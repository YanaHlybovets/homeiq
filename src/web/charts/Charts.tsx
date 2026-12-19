// All charts in one lazily loaded module, so Recharts is only downloaded on pages that show charts.
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { FlatStats, OverviewStats } from "../../shared/types.ts";
import { formatMonth, useFormat, useLocale } from "../format.ts";
import { ChartFrame, TipBox } from "./ChartFrame.tsx";
import { CHART, seriesColor, SERIES } from "./palette.ts";

const tick = { fill: CHART.muted, fontSize: CHART.fontSize };
const monthShort = (m: number, locale: string) => new Intl.DateTimeFormat(locale === "uk" ? "uk-UA" : "en-GB", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2000, m - 1, 1)));

/** Axis ticks in whole hryvnias with thousands grouping ("1 200"); the axis title says "грн". */
function useAxisUah() {
  const locale = useLocale();
  return (kop: number) => new Intl.NumberFormat(locale === "uk" ? "uk-UA" : "en-GB", { maximumFractionDigits: 0 }).format(kop / 100);
}

// ---------------------------------------------------------------- overview: last 12 months, stacked by flat

export function MonthlyByFlatChart({ stats, flats }: { stats: OverviewStats; flats: { id: number; name: string; colorIndex: number }[] }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const locale = useLocale();
  const axis = useAxisUah();
  const data = stats.last12.map((p) => ({ period: p.period, ...Object.fromEntries(flats.map((f) => [`f${f.id}`, p.by_flat[String(f.id)] ?? 0])) }));
  const label = (p: string) => `${monthShort(Number(p.slice(5)), locale)} ${p.slice(2, 4)}`;

  return (
    <ChartFrame
      title={t("charts.last12Title")}
      legend={flats.map((f) => ({ label: f.name, color: seriesColor(f.colorIndex) }))}
      table={
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t("charts.month")}</th>
              {flats.map((f) => (
                <th scope="col" key={f.id}>
                  {f.name}
                </th>
              ))}
              <th scope="col">{t("charts.total")}</th>
            </tr>
          </thead>
          <tbody>
            {stats.last12.map((p) => (
              <tr key={p.period}>
                <th scope="row">{formatMonth(p.period, locale)}</th>
                {flats.map((f) => (
                  <td key={f.id}>{fmt.uah(p.by_flat[String(f.id)] ?? 0)}</td>
                ))}
                <td>
                  <strong>{fmt.uah(Object.values(p.by_flat).reduce((a, b) => a + b, 0))}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis dataKey="period" tickFormatter={label} tick={tick} stroke={CHART.axis} interval="preserveStartEnd" minTickGap={8} />
          <YAxis tickFormatter={axis} tick={tick} stroke={CHART.axis} width={72} label={{ value: t("units.uah"), angle: -90, position: "insideLeft", fill: CHART.muted, fontSize: CHART.fontSize }} />
          <Tooltip
            cursor={{ fill: CHART.cursor }}
            content={({ active, payload, label: l }) =>
              active && payload?.length ? (
                <TipBox
                  title={formatMonth(String(l), locale)}
                  rows={[
                    ...flats.map((f) => ({ label: f.name, value: fmt.uah(Number(payload.find((x) => x.dataKey === `f${f.id}`)?.value ?? 0)), color: seriesColor(f.colorIndex) })),
                    { label: t("charts.total"), value: fmt.uah(payload.reduce((a, x) => a + Number(x.value ?? 0), 0)), color: "transparent" },
                  ]}
                />
              ) : null
            }
          />
          {flats.map((f, i) => (
            <Bar
              key={f.id}
              dataKey={`f${f.id}`}
              name={f.name}
              stackId="flats"
              fill={seriesColor(f.colorIndex)}
              stroke={CHART.surface}
              strokeWidth={2}
              radius={i === flats.length - 1 ? [4, 4, 0, 0] : 0}
              maxBarSize={48}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- this year vs last year

interface YoyRow {
  month: number;
  thisYear: number | null;
  lastYear: number;
}

/**
 * Two lines on one axis: this year (solid) and last year (dashed). Months after
 * the current one are left empty, not drawn as zero.
 */
export function YearOverYearChart({ title, rows, year, format, axisFormat, axisLabel }: { title: string; rows: YoyRow[]; year: number; format: (v: number) => string; axisFormat: (v: number) => string; axisLabel: string }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const thisColor = SERIES[0];
  const lastColor = CHART.axis; // last year recedes: neutral grey, dashed
  const lastIdx = rows.reduce((acc, r, i) => (r.thisYear !== null ? i : acc), -1);
  // When both lines end on the same month, push the higher label up and the lower one down so they never overlap.
  const end = rows[rows.length - 1];
  const sameEnd = lastIdx === rows.length - 1 && end?.thisYear != null;
  const thisHigher = sameEnd && end!.thisYear! >= end!.lastYear;
  const shift = { this: sameEnd ? (thisHigher ? -8 : 9) : 0, last: sameEnd ? (thisHigher ? 9 : -8) : 0 };
  const endLabel = (text: string, idx: number, dy = 0) => (props: { x?: number | string; y?: number | string; index?: number }) =>
    props.index === idx ? (
      <text x={Number(props.x) + 8} y={Number(props.y) + 5 + dy} fill={CHART.text} fontSize={CHART.fontSize} fontWeight={600}>
        {text}
      </text>
    ) : null;

  return (
    <ChartFrame
      title={title}
      legend={[
        { label: String(year), color: thisColor },
        { label: String(year - 1), color: lastColor, dashed: true },
      ]}
      table={
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t("charts.month")}</th>
              <th scope="col">{year}</th>
              <th scope="col">{year - 1}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}>
                <th scope="row">{monthShort(r.month, locale)}</th>
                <td>{r.thisYear === null ? "—" : format(r.thisYear)}</td>
                <td>{format(r.lastYear)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={rows} margin={{ top: 12, right: 56, bottom: 8, left: 8 }}>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis dataKey="month" tickFormatter={(m: number) => monthShort(m, locale)} tick={tick} stroke={CHART.axis} interval="preserveStartEnd" minTickGap={6} />
          <YAxis tickFormatter={axisFormat} tick={tick} stroke={CHART.axis} width={72} label={{ value: axisLabel, angle: -90, position: "insideLeft", fill: CHART.muted, fontSize: CHART.fontSize }} />
          <Tooltip
            cursor={{ stroke: CHART.axis, strokeWidth: 1 }}
            content={({ active, payload, label: l }) =>
              active && payload?.length ? (
                <TipBox
                  title={new Intl.DateTimeFormat(locale === "uk" ? "uk-UA" : "en-GB", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, Number(l) - 1, 1)))}
                  rows={[
                    ...(payload.find((x) => x.dataKey === "thisYear")?.value != null ? [{ label: String(year), value: format(Number(payload.find((x) => x.dataKey === "thisYear")!.value)), color: thisColor }] : []),
                    { label: String(year - 1), value: format(Number(payload.find((x) => x.dataKey === "lastYear")?.value ?? 0)), color: lastColor, dashed: true },
                  ]}
                />
              ) : null
            }
          />
          <Line dataKey="lastYear" stroke={lastColor} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={{ r: 5, stroke: CHART.surface, strokeWidth: 2 }} isAnimationActive={false}>
            <LabelList content={endLabel(String(year - 1), rows.length - 1, shift.last)} />
          </Line>
          <Line dataKey="thisYear" stroke={thisColor} strokeWidth={2} dot={{ r: 4, fill: thisColor, stroke: CHART.surface, strokeWidth: 2 }} activeDot={{ r: 6, stroke: CHART.surface, strokeWidth: 2 }} connectNulls={false} isAnimationActive={false}>
            {lastIdx >= 0 && <LabelList content={endLabel(String(year), lastIdx, shift.this)} />}
          </Line>
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

/** Year-over-year in money. */
export function YoyMoneyChart({ title, rows, year, currentMonth }: { title: string; rows: { month: number; this_year_kop: number; last_year_kop: number }[]; year: number; currentMonth: number | null }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const axis = useAxisUah();
  return (
    <YearOverYearChart
      title={title}
      year={year}
      rows={rows.map((r) => ({ month: r.month, thisYear: currentMonth !== null && r.month > currentMonth ? null : r.this_year_kop, lastYear: r.last_year_kop }))}
      format={fmt.uah}
      axisFormat={axis}
      axisLabel={t("units.uah")}
    />
  );
}

// ---------------------------------------------------------------- by bill kind (one series, sorted)

export function ByKindChart({ stats, year }: { stats: OverviewStats; year: number }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const locale = useLocale();
  const data = stats.by_kind.map((k) => ({ name: locale === "uk" ? k.name_uk : k.name_en, total: k.total_kop }));
  const total = data.reduce((a, d) => a + d.total, 0);
  return (
    <ChartFrame
      title={t("charts.byKindTitle", { year })}
      table={
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t("flat.bill")}</th>
              <th scope="col">{t("charts.total")}</th>
              <th scope="col">{t("charts.share")}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.name}>
                <th scope="row">{d.name}</th>
                <td>{fmt.uah(d.total)}</td>
                <td>{total ? `${Math.round((d.total / total) * 100)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      {data.length === 0 ? (
        <p>{t("charts.noData")}</p>
      ) : (
        <ResponsiveContainer width="100%" height={Math.max(160, data.length * 56)}>
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 140, bottom: 4, left: 8 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="name" tick={{ ...tick, fill: CHART.text }} width={150} stroke={CHART.axis} />
            <Tooltip cursor={{ fill: CHART.cursor }} content={({ active, payload }) => (active && payload?.length ? <TipBox title={String(payload[0]!.payload.name)} rows={[{ label: t("charts.total"), value: fmt.uah(Number(payload[0]!.value)), color: SERIES[0] }]} /> : null)} />
            <Bar dataKey="total" fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={32} isAnimationActive={false}>
              <LabelList dataKey="total" position="right" formatter={(v: unknown) => fmt.uah(Number(v))} fill={CHART.text} fontSize={CHART.fontSize} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- flat page

export function FlatCharts({ stats, currentMonth, names }: { stats: FlatStats; currentMonth: number | null; names: (s: { name_uk: string; name_en: string; custom_name: string | null }) => string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const locale = useLocale();
  return (
    <>
      <YoyMoneyChart title={t("charts.flatMonthlyTitle")} rows={stats.monthly} year={stats.year} currentMonth={currentMonth} />
      {stats.consumption.map((c) => (
        <YearOverYearChart
          key={c.flat_service_id}
          title={t("charts.consumptionTitle", { name: names(c), unit: c.unit ? t(`units.${c.unit}`) : "" })}
          year={stats.year}
          rows={c.months.map((m) => ({ month: m.month, thisYear: currentMonth !== null && m.month > currentMonth ? null : m.this_year_milli, lastYear: m.last_year_milli }))}
          format={(v) => `${fmt.milli(v)} ${c.unit ? t(`units.${c.unit}`) : ""}`}
          axisFormat={(v) => new Intl.NumberFormat(locale === "uk" ? "uk-UA" : "en-GB", { maximumFractionDigits: 0 }).format(v / 1000)}
          axisLabel={c.unit ? t(`units.${c.unit}`) : ""}
        />
      ))}
    </>
  );
}
