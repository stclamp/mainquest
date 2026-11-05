import { TextButton } from "@mainquest/ui";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Page } from "./Page.js";

export function ScreenError() {
  const { t } = useTranslation();
  const router = useRouter();

  return (
    <div role="alert">
      <Page title={t("error.title")}>
        <TextButton onClick={() => void router.invalidate()}>{t("error.retry")}</TextButton>
      </Page>
    </div>
  );
}
