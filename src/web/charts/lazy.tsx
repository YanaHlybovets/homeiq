// Charts load on demand (Recharts is large); a short "Loading…" shows meanwhile.
import { lazy, Suspense, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

const load = () => import("./Charts.tsx");
const MonthlyByFlat = lazy(() => load().then((m) => ({ default: m.MonthlyByFlatChart })));
const YoyMoney = lazy(() => load().then((m) => ({ default: m.YoyMoneyChart })));
const ByKind = lazy(() => load().then((m) => ({ default: m.ByKindChart })));
const Flat = lazy(() => load().then((m) => ({ default: m.FlatCharts })));

function Wait({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return <Suspense fallback={<p role="status">{t("state.loading")}</p>}>{children}</Suspense>;
}

export const MonthlyByFlatChart = (p: ComponentProps<typeof MonthlyByFlat>) => <Wait><MonthlyByFlat {...p} /></Wait>;
export const YoyMoneyChart = (p: ComponentProps<typeof YoyMoney>) => <Wait><YoyMoney {...p} /></Wait>;
export const ByKindChart = (p: ComponentProps<typeof ByKind>) => <Wait><ByKind {...p} /></Wait>;
export const FlatCharts = (p: ComponentProps<typeof Flat>) => <Wait><Flat {...p} /></Wait>;
