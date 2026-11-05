import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page } from "./Page.js";

export function MyGames() {
  const { t } = useTranslation();

  return (
    <Page title={t("nav.myGames")} isHome>
      <div className="first-steps">
        <Link to="/connections" className="text-action">
          {t("home.connectLibrary")}
        </Link>
        <Link to="/search" className="text-action">
          {t("home.findFirstGame")}
        </Link>
      </div>
    </Page>
  );
}
