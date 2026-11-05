import { MutedText } from "@mainquest/ui";
import { useTranslation } from "react-i18next";
import { Page } from "./Page.js";

export function Section({ title }: { title: string }) {
  const { t } = useTranslation();

  return (
    <Page title={title}>
      <MutedText>{t("section.empty")}</MutedText>
    </Page>
  );
}
