import { Link, Outlet } from "@tanstack/react-router";
import { Book, Search, StatsReport, ViewGrid } from "iconoir-react";
import { useTranslation } from "react-i18next";
import logoUrl from "../assets/logo.svg";
import { AccountMenu } from "./AccountMenu.js";
import { SearchField } from "./SearchField.js";

const currentOnly = { exact: true, includeSearch: false };

export function AppShell() {
  const { t } = useTranslation();

  return (
    <div className="shell">
      <header className="header">
        <Link to="/" className="logo">
          <img src={logoUrl} alt="" width="11" height="24" />
          MainQuest
        </Link>
        <nav aria-label={t("nav.label")} className="header-nav wide-only">
          <Link to="/" activeOptions={currentOnly}>
            {t("nav.myGames")}
          </Link>
          <Link to="/diary" activeOptions={currentOnly}>
            {t("nav.diary")}
          </Link>
          <Link to="/stats" activeOptions={currentOnly}>
            {t("nav.stats")}
          </Link>
        </nav>
        <div className="header-tools wide-only">
          <SearchField />
          <AccountMenu variant="header" />
        </div>
      </header>

      <main className="main">
        <Outlet />
      </main>

      <nav aria-label={t("nav.label")} className="bottom-nav">
        <Link to="/" activeOptions={currentOnly}>
          <ViewGrid aria-hidden="true" />
          {t("nav.myGames")}
        </Link>
        <Link to="/diary" activeOptions={currentOnly}>
          <Book aria-hidden="true" />
          {t("nav.diary")}
        </Link>
        <Link to="/stats" activeOptions={currentOnly}>
          <StatsReport aria-hidden="true" />
          {t("nav.stats")}
        </Link>
        <Link to="/search" activeOptions={currentOnly}>
          <Search aria-hidden="true" />
          {t("nav.search")}
        </Link>
        <AccountMenu variant="bottom" />
      </nav>
    </div>
  );
}
