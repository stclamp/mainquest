import { useTranslation } from "react-i18next";
import { TextRouterLink } from "../shell/links.js";
import { Page } from "./Page.js";

export function NotFound() {
  const { t } = useTranslation();

  return (
    <Page title={t("notFound.title")}>
      <TextRouterLink to="/">{t("nav.myGames")}</TextRouterLink>
    </Page>
  );
}
