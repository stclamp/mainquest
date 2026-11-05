import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page } from "./Page.js";

export function NotFound() {
  const { t } = useTranslation();

  return (
    <Page title={t("notFound.title")}>
      <Link to="/" className="text-action">
        {t("nav.myGames")}
      </Link>
    </Page>
  );
}
