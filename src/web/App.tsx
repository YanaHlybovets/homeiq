import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, NavLink, Route, Routes } from "react-router";
import { api, ApiRequestError } from "./api.ts";
import { Preferences } from "./components/Preferences.tsx";
import { applyPrefs } from "./prefs.ts";
import { useOnline } from "./pwa.ts";
import { AdminBackup } from "./pages/admin/AdminBackup.tsx";
import { AdminBillKinds } from "./pages/admin/AdminBillKinds.tsx";
import { AdminFlat } from "./pages/admin/AdminFlat.tsx";
import { AdminFlats } from "./pages/admin/AdminFlats.tsx";
import { AdminLayout } from "./pages/admin/AdminLayout.tsx";
import { AdminUsers } from "./pages/admin/AdminUsers.tsx";
import { FlatPage } from "./pages/flat/FlatPage.tsx";
import { Flats } from "./pages/Flats.tsx";
import { Overview } from "./pages/Overview.tsx";

export function App() {
  const { t } = useTranslation();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const online = useOnline();

  useEffect(() => {
    if (me.data) applyPrefs(me.data);
  }, [me.data]);

  return (
    <>
      <a className="skip-link" href="#main">
        {t("app.skipToContent")}
      </a>
      <div role="status" aria-live="polite">
        {!online && <p className="offline-banner">{t("app.offline")}</p>}
      </div>
      <header className="topbar">
        <span className="brand">{t("app.name")}</span>
        <nav aria-label={t("nav.label")}>
          <ul className="mainnav">
            <li>
              <NavLink to="/" end>
                {t("nav.overview")}
              </NavLink>
            </li>
            <li>
              <NavLink to="/flats">{t("nav.flats")}</NavLink>
            </li>
            <li>
              <NavLink to="/admin">{t("nav.admin")}</NavLink>
            </li>
          </ul>
        </nav>
        {me.data && <Preferences user={me.data} />}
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
            <Route path="/" element={<Overview user={me.data} />} />
            <Route path="/flats" element={<Flats />} />
            <Route path="/flats/:id" element={<FlatPage />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<Navigate to="flats" replace />} />
              <Route path="flats" element={<AdminFlats />} />
              <Route path="flats/:id" element={<AdminFlat />} />
              <Route path="bill-kinds" element={<AdminBillKinds />} />
              <Route path="users" element={<AdminUsers />} />
              <Route path="backup" element={<AdminBackup />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </main>
    </>
  );
}
