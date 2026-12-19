import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { m } from "motion/react";
import { Link, Navigate, NavLink, Route, Routes } from "react-router";
import { api, ApiRequestError } from "./api.ts";
import { BrandMark, Icon, type IconName } from "./components/Icon.tsx";
import { Preferences } from "./components/Preferences.tsx";
import { useOnline } from "./pwa.ts";
import { AdminBackup } from "./pages/admin/AdminBackup.tsx";
import { AdminBillKinds } from "./pages/admin/AdminBillKinds.tsx";
import { AdminFlat } from "./pages/admin/AdminFlat.tsx";
import { AdminFlats } from "./pages/admin/AdminFlats.tsx";
import { AdminLayout } from "./pages/admin/AdminLayout.tsx";
import { FlatPage } from "./pages/flat/FlatPage.tsx";
import { Flats } from "./pages/Flats.tsx";
import { Overview } from "./pages/Overview.tsx";

const NAV: { to: string; key: string; icon: IconName; end?: boolean }[] = [
  { to: "/", key: "nav.overview", icon: "home", end: true },
  { to: "/flats", key: "nav.flats", icon: "building" },
  { to: "/admin", key: "nav.admin", icon: "settings" },
];

export function App() {
  const { t } = useTranslation();
  // Confirms the API answers (and, if the app is ever closed again, that this login is allowed).
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const online = useOnline();

  return (
    <>
      <a className="skip-link" href="#main">
        {t("app.skipToContent")}
      </a>
      <div role="status" aria-live="polite">
        {!online && <p className="offline-banner">{t("app.offline")}</p>}
      </div>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand" aria-label={`${t("app.name")}, ${t("nav.overview")}`}>
            <BrandMark />
            <span className="brand-word" translate="no">{t("app.name")}</span>
          </Link>
          <nav aria-label={t("nav.label")} className="topnav">
            <ul className="mainnav">
              {NAV.map((n) => (
                <li key={n.to}>
                  <NavLink to={n.to} end={n.end}>
                    {({ isActive }) => (
                      <>
                        {isActive && <m.span layoutId="nav-pill" className="pill" aria-hidden="true" />}
                        <Icon name={n.icon} size={22} />
                        <span className="nav-label">{t(n.key)}</span>
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <Preferences />
        </div>
      </header>
      <main id="main" className="page" tabIndex={-1}>
        {me.isPending ? (
          <p role="status">{t("state.loading")}</p>
        ) : me.isError ? (
          <p role="alert" className="notice notice--error">
            {t(me.error instanceof ApiRequestError && me.error.status === 403 ? "state.forbidden" : "state.error")}
          </p>
        ) : (
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/flats" element={<Flats />} />
            <Route path="/flats/:id" element={<FlatPage />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<Navigate to="flats" replace />} />
              <Route path="flats" element={<AdminFlats />} />
              <Route path="flats/:id" element={<AdminFlat />} />
              <Route path="bill-kinds" element={<AdminBillKinds />} />
              <Route path="backup" element={<AdminBackup />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </main>
    </>
  );
}
