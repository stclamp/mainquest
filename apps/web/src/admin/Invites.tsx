import {
  Button,
  Dialog,
  DialogActions,
  FormMessage,
  FormSection,
  MutedText,
  Row,
  RowActions,
  Rows,
  Skeleton,
  TextButton,
} from "@mainquest/ui";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../api.js";
import { useApi } from "../auth/session.js";
import { LinkBox } from "./LinkBox.js";
import { SectionFailed } from "./SectionFailed.js";

function invitesQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ["admin", "invites"],
    queryFn: () => api.admin.listInvites(),
    retry: false,
  });
}

export function Invites() {
  const { t, i18n } = useTranslation();
  const { api, queryClient } = useApi();
  const invites = useQuery(invitesQuery(api));
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<string>();
  const [link, setLink] = useState<string>();
  const [message, setMessage] = useState<string>();
  const createButton = useRef<HTMLButtonElement>(null);
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const refresh = () => queryClient.invalidateQueries({ queryKey: invitesQuery(api).queryKey });

  async function create() {
    setBusy(true);
    setMessage(undefined);
    try {
      setLink((await api.admin.createInvite()).url);
      await refresh();
    } catch {
      setMessage(t("admin.linkFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (revoking !== undefined) return;
    setRevoking(id);
    setMessage(undefined);
    try {
      await api.admin.revokeInvite({ id });
      await refresh();
      // The pressed button left with its row.
      createButton.current?.focus();
    } catch {
      setMessage(t("admin.actionFailed"));
    } finally {
      setRevoking(undefined);
    }
  }

  return (
    <FormSection title={t("admin.invites")}>
      <Button ref={createButton} busy={busy} onClick={() => void create()}>
        {t("admin.createInvite")}
      </Button>
      <FormMessage>{message}</FormMessage>
      {invites.isError ? <SectionFailed onRetry={() => void invites.refetch()} /> : null}
      {invites.isPending ? <Skeleton /> : null}
      {invites.data?.invites.length === 0 ? <MutedText>{t("admin.noInvites")}</MutedText> : null}
      {invites.data?.invites.length ? (
        <Rows>
          {invites.data.invites.map((invite) => (
            <Row key={invite.id}>
              <span>
                {t("admin.inviteRow", {
                  created: day.format(new Date(invite.createdAt)),
                  expires: day.format(new Date(invite.expiresAt)),
                })}
              </span>
              <RowActions>
                <TextButton
                  aria-disabled={revoking !== undefined || undefined}
                  onClick={() => void revoke(invite.id)}
                >
                  {t("admin.revoke")}
                </TextButton>
              </RowActions>
            </Row>
          ))}
        </Rows>
      ) : null}
      <Dialog
        title={t("admin.linkTitleInvite")}
        open={link !== undefined}
        onOpenChange={() => {
          setLink(undefined);
        }}
        returnFocus={createButton}
      >
        {link === undefined ? null : <LinkBox url={link} note={t("admin.linkOnceInvite")} />}
        <DialogActions>
          <Button
            onClick={() => {
              setLink(undefined);
            }}
          >
            {t("admin.close")}
          </Button>
        </DialogActions>
      </Dialog>
    </FormSection>
  );
}
