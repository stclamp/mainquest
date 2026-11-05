import { useTranslation } from "react-i18next";
import { Page } from "./Page.js";

export function Section({ title }: { title: string }) {
  const { t } = useTranslation();

  return (
    <Page title={title}>
      <p className="muted">{t("section.empty")}</p>
    </Page>
  );
}
