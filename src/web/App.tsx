import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Route, Routes } from "react-router";
import { api, ApiRequestError } from "./api.ts";

function Hello() {
  const { t, i18n } = useTranslation();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });

  useEffect(() => {
    if (me.data) {
      void i18n.changeLanguage(me.data.locale);
      document.documentElement.style.setProperty("--font-scale", String(me.data.font_scale / 100));
    }
  }, [me.data, i18n]);

  if (me.isPending) return <p role="status">{t("state.loading")}</p>;
  if (me.isError) {
    const forbidden = me.error instanceof ApiRequestError && me.error.status === 403;
    return <p role="alert" className="notice notice--error">{t(forbidden ? "state.forbidden" : "state.error")}</p>;
  }
  return (
    <section className="card" aria-labelledby="hello-title">
      <h1 id="hello-title">{t("hello.greeting", { name: me.data.display_name })}</h1>
      <p>{t("hello.signedInAs", { email: me.data.email })}</p>
      <p>{t("hello.next")}</p>
    </section>
  );
}

export function App() {
  const { t } = useTranslation();
  return (
    <>
      <header className="topbar">
        <span className="brand">{t("app.name")}</span>
        <span className="tagline">{t("app.tagline")}</span>
      </header>
      <main id="main" className="page">
        <Routes>
          <Route path="*" element={<Hello />} />
        </Routes>
      </main>
    </>
  );
}
