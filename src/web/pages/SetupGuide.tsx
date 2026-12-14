import { useTranslation } from "react-i18next";
import { Link } from "react-router";

/** First launch: what to do, in order. */
export function SetupGuide() {
  const { t } = useTranslation();
  return (
    <section className="card" aria-labelledby="setup-title">
      <h2 id="setup-title">{t("setup.title")}</h2>
      <p>{t("setup.intro")}</p>
      <ol className="steps">
        <li>{t("setup.step1")}</li>
        <li>{t("setup.step2")}</li>
        <li>{t("setup.step3")}</li>
        <li>{t("setup.step4")}</li>
      </ol>
      <Link className="btn btn--primary" to="/admin/flats?new=1">
        {t("setup.start")}
      </Link>
    </section>
  );
}
