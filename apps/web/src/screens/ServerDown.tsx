import { AuthFrame, MutedText, TextButton } from "@mainquest/ui";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

/** Shown when the first question to the server gets no answer, so no shell is known yet. */
export function ServerDown() {
  const { t } = useTranslation();
  const router = useRouter();

  return (
    <AuthFrame>
      <div role="alert">
        <MutedText>{t("error.serverDown")}</MutedText>
        <TextButton onClick={() => void router.invalidate()}>{t("error.retry")}</TextButton>
      </div>
    </AuthFrame>
  );
}
