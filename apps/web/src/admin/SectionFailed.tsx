import { FormMessage, TextButton } from "@mainquest/ui";
import { useTranslation } from "react-i18next";

/** A section fails on its own, so the rest of the screen stays usable. */
export function SectionFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();

  return (
    <>
      <FormMessage>{t("admin.loadFailed")}</FormMessage>
      <TextButton onClick={onRetry}>{t("error.retry")}</TextButton>
    </>
  );
}
