import { ServerNotice, TextButton } from "@mainquest/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { rememberHidden, wasHidden } from "../admin/hidden-notice.js";
import { useApi } from "../auth/session.js";
import { TextRouterLink } from "../shell/links.js";
import { connectionsOptions } from "./queries.js";

/** Tells the person that their own Epic Games sign-in ended, which only they can renew. */
export function EpicNotice() {
  const { t } = useTranslation();
  const { api } = useApi();
  const list = useQuery(connectionsOptions(api));
  const [hidden, setHidden] = useState<string>();
  const connection = list.data?.cards.find(({ provider }) => provider === "epic")?.connection;
  if (connection?.status !== "signed_out") return null;
  // Another sign-in that ends is news, even after this one was hidden.
  const shown = [connection.id, connection.signedInAt, connection.signInDisabled].join("|");
  if (hidden === shown || wasHidden(shown, "epic")) return null;

  return (
    <ServerNotice
      label={t("home.epicRegion")}
      hide={
        <TextButton
          onClick={() => {
            rememberHidden(shown, "epic");
            setHidden(shown);
          }}
        >
          {t("home.tokenHide")}
        </TextButton>
      }
    >
      {connection.signInDisabled ? (
        <span>{t("connections.signInDisabled")}</span>
      ) : (
        <>
          <span>{t("home.epicSignedOut")}</span>
          <TextRouterLink to="/connections">{t("home.epicSignIn")}</TextRouterLink>
        </>
      )}
    </ServerNotice>
  );
}
