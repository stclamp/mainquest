import type { KeyProvider, KeyStatus, PsnTokenState } from "@mainquest/contracts";
import {
  Button,
  Dialog,
  FormMessage,
  SettingRow,
  SettingRowNote,
  SettingRows,
  Skeleton,
  TextButton,
} from "@mainquest/ui";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi, useUser } from "../auth/session.js";
import { NotFound } from "../screens/NotFound.js";
import { SettingsPage } from "../settings/SettingsPage.js";
import { IgdbKeyForm, KeyGuideLink, keysQuery, PsnTokenForm, SteamKeyForm } from "./keys.js";
import { SectionFailed } from "./SectionFailed.js";
import { XboxSignInEntry } from "./XboxSignIn.js";

const XBOX_SIGN_IN_POLL_MS = 3000;

const STATUS_TEXT = {
  missing: "admin.statusMissing",
  stored: "admin.statusStored",
  environment: "admin.statusEnvironment",
  undecryptable: "admin.statusUndecryptable",
} as const;

const FORMS = { igdb: IgdbKeyForm, steam: SteamKeyForm, psn: PsnTokenForm } as const;

/** The PlayStation token's estimated end, and Sony's refusal once it came. */
function TokenNote({ token }: { token: PsnTokenState }) {
  const { t, i18n } = useTranslation();
  const end = new Date(token.expiresAt);
  const date = new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long" }).format(
    end,
  );
  if (token.refused) return <FormMessage>{t("keys.refused")}</FormMessage>;
  if (end.getTime() <= Date.now()) return <FormMessage>{t("keys.expired", { date })}</FormMessage>;
  return <span>{t("keys.expiresAround", { date })}</span>;
}

function KeyEntry({
  provider,
  status,
  token = null,
}: {
  provider: KeyProvider;
  status: KeyStatus;
  token?: PsnTokenState | null;
}) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [isEditing, setIsEditing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [isRemoving, setIsRemoving] = useState(false);
  // One button throughout: setting a key turns it from "Set" into "Replace" while it holds focus.
  const editButton = useRef<HTMLButtonElement>(null);
  const KeyForm = FORMS[provider];
  const title = t(`keys.${provider}.title`);

  async function remove() {
    if (isRemoving) return;
    setIsRemoving(true);
    setNotice(undefined);
    try {
      await api.admin.deleteKey({ provider });
      await queryClient.invalidateQueries({ queryKey: keysQuery(api).queryKey });
      // The pressed button is gone by now, and focus would fall back to the page.
      requestAnimationFrame(() => {
        editButton.current?.focus();
      });
    } catch {
      setNotice(t("admin.actionFailed"));
    } finally {
      setIsRemoving(false);
    }
  }

  return (
    <>
      <SettingRow
        label={title}
        value={t(STATUS_TEXT[status])}
        actions={
          status === "environment" ? null : (
            <>
              <TextButton
                ref={editButton}
                aria-label={`${t(status === "stored" ? "admin.replace" : "keys.set")}: ${title}`}
                aria-disabled={isRemoving || undefined}
                onClick={() => {
                  if (isRemoving) return;
                  setNotice(undefined);
                  setIsEditing(true);
                }}
              >
                {t(status === "stored" ? "admin.replace" : "keys.set")}
              </TextButton>
              {status === "stored" ? (
                <TextButton
                  aria-label={`${t("admin.delete")}: ${title}`}
                  aria-disabled={isRemoving || undefined}
                  onClick={() => void remove()}
                >
                  {t("admin.delete")}
                </TextButton>
              ) : null}
            </>
          )
        }
      />
      {token ? (
        <SettingRowNote>
          <TokenNote token={token} />
        </SettingRowNote>
      ) : null}
      {notice ? (
        <SettingRowNote>
          <FormMessage>{notice}</FormMessage>
        </SettingRowNote>
      ) : null}
      <Dialog title={title} open={isEditing} onOpenChange={setIsEditing} returnFocus={editButton}>
        {provider === "psn" ? null : <KeyGuideLink provider={provider} />}
        <KeyForm
          autoFocus
          onSaved={(verified) => {
            setIsEditing(false);
            setNotice(verified ? undefined : t(`keys.${provider}.unverified`));
          }}
          actions={(saving) => (
            <>
              <Button type="submit" variant="main" busy={saving}>
                {t("admin.save")}
              </Button>
              <Button
                onClick={() => {
                  setIsEditing(false);
                }}
              >
                {t("admin.cancel")}
              </Button>
            </>
          )}
        />
      </Dialog>
    </>
  );
}

export function ApiKeys() {
  const { t } = useTranslation();
  const { api } = useApi();
  const { role } = useUser();
  const keys = useQuery({
    ...keysQuery(api),
    enabled: role === "admin",
    // While a code for Xbox is on screen, the server's wait for the sign-in shows up here.
    refetchInterval: ({ state }) =>
      state.data?.xbox.state === "waiting" ? XBOX_SIGN_IN_POLL_MS : false,
  });

  if (role !== "admin") return <NotFound />;

  return (
    <SettingsPage title={t("settings.keys")}>
      <SettingRows>
        {keys.isError ? (
          <SettingRowNote>
            <SectionFailed onRetry={() => void keys.refetch()} />
          </SettingRowNote>
        ) : null}
        {keys.isPending ? (
          <SettingRowNote>
            <Skeleton />
          </SettingRowNote>
        ) : null}
        {keys.data ? (
          <>
            <KeyEntry provider="igdb" status={keys.data.igdb} />
            <KeyEntry provider="steam" status={keys.data.steam} />
            <KeyEntry provider="psn" status={keys.data.psn} token={keys.data.psnToken} />
            <XboxSignInEntry xbox={keys.data.xbox} />
          </>
        ) : null}
      </SettingRows>
    </SettingsPage>
  );
}
