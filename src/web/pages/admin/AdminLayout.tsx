import { useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router";

export function AdminLayout() {
  const { t } = useTranslation();
  return (
    <>
      <h1>{t("admin.title")}</h1>
      <nav aria-label={t("admin.sections")}>
        <ul className="subnav">
          <li>
            <NavLink to="/admin/flats">{t("admin.flatsTab")}</NavLink>
          </li>
          <li>
            <NavLink to="/admin/bill-kinds">{t("admin.kindsTab")}</NavLink>
          </li>
          <li>
            <NavLink to="/admin/users">{t("admin.usersTab")}</NavLink>
          </li>
          <li>
            <NavLink to="/admin/backup">{t("admin.backupTab")}</NavLink>
          </li>
        </ul>
      </nav>
      <Outlet />
    </>
  );
}
