import { ActionRow } from "@mainquest/ui";
import { useTranslation } from "react-i18next";
import { TextRouterLink } from "../shell/links.js";
import { Page } from "./Page.js";

export function MyGames() {
  const { t } = useTranslation();

  return (
    <Page title={t("nav.myGames")} isHome>
      <ActionRow>
        <TextRouterLink to="/connections">{t("home.connectLibrary")}</TextRouterLink>
        <TextRouterLink to="/search">{t("home.findFirstGame")}</TextRouterLink>
      </ActionRow>
    </Page>
  );
}
