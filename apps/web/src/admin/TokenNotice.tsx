import { ServerNotice, TextButton } from "@mainquest/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi, useUser } from "../auth/session.js";
import { TextRouterLink } from "../shell/links.js";
import { rememberHidden, wasHidden } from "./hidden-notice.js";
import { noticesQuery } from "./keys.js";

/**
 * Tells the admin, ahead of time, that the PlayStation token needs renewing, and that Microsoft
 * no longer takes the Xbox sign-in. Both can show, one under the other.
 */
export function TokenNotice() {
  const { role } = useUser();
  return role === "admin" ? (
    <>
      <AdminTokenNotice />
      <XboxNotice />
    </>
  ) : null;
}

function XboxNotice() {
  const { t } = useTranslation();
  const { api } = useApi();
  const notices = useQuery(noticesQuery(api));
  const [hidden, setHidden] = useState<string>();
  const shown = notices.data?.xboxSignIn ?? undefined;
  if (!shown || hidden === shown || wasHidden(shown, "xbox")) return null;

  return (
    <ServerNotice
      label={t("home.xboxRegion")}
      hide={
        <TextButton
          onClick={() => {
            rememberHidden(shown, "xbox");
            setHidden(shown);
          }}
        >
          {t("home.tokenHide")}
        </TextButton>
      }
    >
      <span>{t(shown === "revoked" ? "home.xboxRevoked" : "home.xboxClientDisabled")}</span>
      <TextRouterLink to="/settings/keys">{t("home.xboxSignIn")}</TextRouterLink>
    </ServerNotice>
  );
}

function AdminTokenNotice() {
  const { t, i18n } = useTranslation();
  const { api } = useApi();
  const notices = useQuery(noticesQuery(api));
  const [hidden, setHidden] = useState<string>();
  const token = notices.data?.psnToken;
  // A refusal is news even after the admin hid the warning about the date.
  const shown = token ? `${token.expiresAt}|${String(token.refused)}` : undefined;
  if (!token || !shown || hidden === shown || wasHidden(shown)) return null;

  const end = new Date(token.expiresAt);
  const date = new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long" }).format(
    end,
  );
  const now = new Date();
  const today = end.toDateString() === now.toDateString();
  const text = token.refused
    ? t("home.tokenRefused")
    : end <= now
      ? t("home.tokenExpired", { date })
      : today
        ? t("home.tokenToday")
        : t("home.tokenSoon", { date });

  return (
    <ServerNotice
      label={t("home.tokenRegion")}
      hide={
        <TextButton
          onClick={() => {
            rememberHidden(shown);
            setHidden(shown);
          }}
        >
          {t("home.tokenHide")}
        </TextButton>
      }
    >
      <span>{text}</span>
      <TextRouterLink to="/settings/keys">{t("home.tokenRenew")}</TextRouterLink>
    </ServerNotice>
  );
}
