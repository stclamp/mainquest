import {
  Button,
  Dialog,
  DialogActions,
  PersonRow,
  SettingRowNote,
  Skeleton,
  TextButton,
} from "@mainquest/ui";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState, type RefObject } from "react";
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

interface CreateInviteProps {
  buttonRef: RefObject<HTMLButtonElement | null>;
  onMessage: (message: string | undefined) => void;
}

export function CreateInvite({ buttonRef, onMessage }: CreateInviteProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string>();

  async function create() {
    setBusy(true);
    onMessage(undefined);
    try {
      setLink((await api.admin.createInvite()).url);
      await queryClient.invalidateQueries({ queryKey: invitesQuery(api).queryKey });
    } catch {
      onMessage(t("admin.linkFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button ref={buttonRef} variant="main" busy={busy} onClick={() => void create()}>
        {t("admin.createInvite")}
      </Button>
      <Dialog
        title={t("admin.linkTitleInvite")}
        open={link !== undefined}
        onOpenChange={() => {
          setLink(undefined);
        }}
        returnFocus={buttonRef}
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
    </>
  );
}

interface InviteRowsProps {
  /** Where focus goes when a revoked row takes the pressed button with it. */
  createButton: RefObject<HTMLButtonElement | null>;
  onMessage: (message: string | undefined) => void;
}

/** The invitations still open, as rows of a list shared with the people. */
export function InviteRows({ createButton, onMessage }: InviteRowsProps) {
  const { t, i18n } = useTranslation();
  const { api, queryClient } = useApi();
  const invites = useQuery(invitesQuery(api));
  const [revoking, setRevoking] = useState<string>();
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });

  async function revoke(id: string) {
    if (revoking !== undefined) return;
    setRevoking(id);
    onMessage(undefined);
    try {
      await api.admin.revokeInvite({ id });
      await queryClient.invalidateQueries({ queryKey: invitesQuery(api).queryKey });
      createButton.current?.focus();
    } catch {
      onMessage(t("admin.actionFailed"));
    } finally {
      setRevoking(undefined);
    }
  }

  if (invites.isError) {
    return (
      <SettingRowNote>
        <SectionFailed onRetry={() => void invites.refetch()} />
      </SettingRowNote>
    );
  }
  if (!invites.data) {
    return (
      <SettingRowNote>
        <Skeleton rows={1} />
      </SettingRowNote>
    );
  }

  return invites.data.invites.map((invite) => (
    <PersonRow
      key={invite.id}
      name={t("admin.invite")}
      detail={t("admin.inviteRow", {
        created: day.format(new Date(invite.createdAt)),
        expires: day.format(new Date(invite.expiresAt)),
      })}
      action={
        <TextButton
          aria-disabled={revoking !== undefined || undefined}
          onClick={() => void revoke(invite.id)}
        >
          {t("admin.revoke")}
        </TextButton>
      }
    />
  ));
}
