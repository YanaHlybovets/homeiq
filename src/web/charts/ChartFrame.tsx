import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface LegendItem {
  label: string;
  color: string;
  /** Dashed line sample, for "last year". */
  dashed?: boolean;
}

/**
 * A chart with its title, a large text legend (colour is never the only cue),
 * and a switch to the same numbers as a table.
 */
export function ChartFrame({ title, legend, table, children }: { title: string; legend?: LegendItem[]; table: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  const [asTable, setAsTable] = useState(false);
  const titleId = useId();
  return (
    <figure className="chart card" aria-labelledby={titleId}>
      <div className="chart-head">
        <figcaption id={titleId} className="chart-title">
          {title}
        </figcaption>
        <button type="button" className="btn" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
          {asTable ? t("charts.showChart") : t("charts.showTable")}
        </button>
      </div>
      {legend && legend.length > 1 && (
        <ul className="chart-legend">
          {legend.map((l) => (
            <li key={l.label}>
              <svg width="28" height="14" aria-hidden="true">
                {l.dashed ? (
                  <line x1="1" y1="7" x2="27" y2="7" stroke={l.color} strokeWidth="3" strokeDasharray="5 3" />
                ) : (
                  <rect x="1" y="1" width="26" height="12" rx="3" fill={l.color} />
                )}
              </svg>
              {l.label}
            </li>
          ))}
        </ul>
      )}
      {asTable ? <div className="table-scroll">{table}</div> : <div className="chart-plot">{children}</div>}
    </figure>
  );
}

/** Tooltip box in the app's text colours (values never in the series colour). */
export function TipBox({ title, rows }: { title: string; rows: { label: string; value: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="chart-tip">
      <p className="chart-tip-title">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="chart-tip-row">
          <span className="chart-tip-swatch" style={{ background: r.dashed ? "transparent" : r.color, borderColor: r.color }} aria-hidden="true" />
          {r.label}: <strong>{r.value}</strong>
        </p>
      ))}
    </div>
  );
}
