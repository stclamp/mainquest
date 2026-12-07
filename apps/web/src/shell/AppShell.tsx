import { AppFrame, AppMain, BottomNav, TopBar, TopBarNav, TopBarTools } from "@mainquest/ui";
import { Outlet, useMatchRoute } from "@tanstack/react-router";
import { Book, Search, StatsReport, ViewGrid } from "iconoir-react";
import { useTranslation } from "react-i18next";
import { useAuthState, UserContext } from "../auth/session.js";
import { SaveNotice } from "../library/SaveNotice.js";
import { AccountMenu } from "./AccountMenu.js";
import { BottomNavRouterLink, LogoRouterLink, TopBarRouterLink } from "./links.js";
import { SearchField } from "./SearchField.js";

const currentOnly = { exact: true, includeSearch: false };

export function AppShell() {
  const { t } = useTranslation();
  const matchRoute = useMatchRoute();
  // The menu opens this year's summary, yet stays marked on all time and on every other year.
  const statsYear = { year: String(new Date().getFullYear()) };
  const onStats = matchRoute({ to: "/stats", fuzzy: true }) !== false;
  const statsCurrent = onStats ? ("page" as const) : undefined;

  // Empty for the moment between a session ending and the redirect away from here.
  const user = useAuthState()?.user;
  if (!user) return null;

  return (
    <UserContext value={user}>
      <SaveNotice>
        <AppFrame>
          <TopBar>
            <LogoRouterLink to="/">MainQuest</LogoRouterLink>
            <TopBarNav aria-label={t("nav.label")}>
              <TopBarRouterLink to="/" activeOptions={currentOnly}>
                {t("nav.myGames")}
              </TopBarRouterLink>
              <TopBarRouterLink to="/diary" activeOptions={currentOnly}>
                {t("nav.diary")}
              </TopBarRouterLink>
              <TopBarRouterLink to="/stats/$year" params={statsYear} aria-current={statsCurrent}>
                {t("nav.stats")}
              </TopBarRouterLink>
            </TopBarNav>
            <TopBarTools>
              <SearchField />
              <AccountMenu variant="header" />
            </TopBarTools>
          </TopBar>

          <AppMain>
            <Outlet />
          </AppMain>

          <BottomNav aria-label={t("nav.label")}>
            <BottomNavRouterLink to="/" activeOptions={currentOnly}>
              <ViewGrid aria-hidden="true" />
              {t("nav.myGames")}
            </BottomNavRouterLink>
            <BottomNavRouterLink to="/diary" activeOptions={currentOnly}>
              <Book aria-hidden="true" />
              {t("nav.diary")}
            </BottomNavRouterLink>
            <BottomNavRouterLink to="/stats/$year" params={statsYear} aria-current={statsCurrent}>
              <StatsReport aria-hidden="true" />
              {t("nav.stats")}
            </BottomNavRouterLink>
            <BottomNavRouterLink to="/search" activeOptions={currentOnly}>
              <Search aria-hidden="true" />
              {t("nav.search")}
            </BottomNavRouterLink>
            <AccountMenu variant="bottom" />
          </BottomNav>
        </AppFrame>
      </SaveNotice>
    </UserContext>
  );
}
