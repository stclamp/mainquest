import type { KeyProvider, KeyStatus } from "@mainquest/contracts";
import {
  ActionRow,
  Button,
  FormColumn,
  FormMessage,
  FormSection,
  Hint,
  Skeleton,
  TextButton,
} from "@mainquest/ui";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { IgdbKeyForm, keysQuery, SteamKeyForm } from "./keys.js";
import { SectionFailed } from "./SectionFailed.js";

const STATUS_TEXT = {
  missing: "admin.statusMissing",
  stored: "admin.statusStored",
  environment: "admin.statusEnvironment",
  undecryptable: "admin.statusUndecryptable",
} as const;

function KeyEntry({ provider, status }: { provider: KeyProvider; status: KeyStatus }) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [isReplacing, setIsReplacing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [isRemoving, setIsRemoving] = useState(false);
  const entry = useRef<HTMLDivElement>(null);
  const KeyForm = provider === "igdb" ? IgdbKeyForm : SteamKeyForm;
  const showsForm = isReplacing || status === "missing" || status === "undecryptable";

  /** The button that was pressed is gone by now, and focus would fall back to the page. */
  function keepFocusHere() {
    requestAnimationFrame(() => {
      entry.current?.focus();
    });
  }

  async function remove() {
    if (isRemoving) return;
    setIsRemoving(true);
    setNotice(undefined);
    try {
      await api.admin.deleteKey({ provider });
      await queryClient.invalidateQueries({ queryKey: keysQuery(api).queryKey });
      keepFocusHere();
    } catch {
      setNotice(t("admin.actionFailed"));
    } finally {
      setIsRemoving(false);
    }
  }

  return (
    <div ref={entry} tabIndex={-1}>
      <FormSection title={t(`keys.${provider}.title`)}>
        <Hint>{t(STATUS_TEXT[status])}</Hint>
        {showsForm ? (
          <KeyForm
            autoFocus={isReplacing}
            onSaved={(verified) => {
              setIsReplacing(false);
              keepFocusHere();
              setNotice(verified ? undefined : t(`keys.${provider}.unverified`));
            }}
            actions={(saving) => (
              <Button type="submit" busy={saving}>
                {t("admin.save")}
              </Button>
            )}
          />
        ) : null}
        {isReplacing ? (
          <TextButton
            onClick={() => {
              setIsReplacing(false);
              keepFocusHere();
            }}
          >
            {t("admin.cancel")}
          </TextButton>
        ) : null}
        {status === "stored" && !isReplacing ? (
          <ActionRow>
            <TextButton
              aria-disabled={isRemoving || undefined}
              onClick={() => {
                if (isRemoving) return;
                setNotice(undefined);
                setIsReplacing(true);
              }}
            >
              {t("admin.replace")}
            </TextButton>
            <TextButton aria-disabled={isRemoving || undefined} onClick={() => void remove()}>
              {t("admin.delete")}
            </TextButton>
          </ActionRow>
        ) : null}
        <FormMessage>{notice}</FormMessage>
      </FormSection>
    </div>
  );
}

export function ApiKeys() {
  const { t } = useTranslation();
  const { api } = useApi();
  const keys = useQuery(keysQuery(api));

  return (
    <FormSection title={t("admin.apiKeys")}>
      {keys.isError ? <SectionFailed onRetry={() => void keys.refetch()} /> : null}
      {keys.isPending ? <Skeleton /> : null}
      {keys.data ? (
        <FormColumn>
          <KeyEntry provider="igdb" status={keys.data.igdb} />
          <KeyEntry provider="steam" status={keys.data.steam} />
        </FormColumn>
      ) : null}
    </FormSection>
  );
}
