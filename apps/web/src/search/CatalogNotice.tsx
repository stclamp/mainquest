import { useTranslation } from "react-i18next";
import { useUser } from "../auth/session.js";
import { TextRouterLink } from "../shell/links.js";

/** Why the catalog has no games to offer, when the reason isn't that nothing matched. */
export function CatalogNotConfigured() {
  const { t } = useTranslation();
  const { role } = useUser();

  return (
    <>
      {t("search.catalogUnconfigured")}.{" "}
      {role === "admin" ? (
        <TextRouterLink to="/settings/keys">{t("search.catalogSetUp")}</TextRouterLink>
      ) : (
        t("search.catalogAdmin")
      )}
    </>
  );
}
