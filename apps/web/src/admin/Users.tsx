import {
  Button,
  Dialog,
  DialogActions,
  DialogList,
  DialogListButton,
  Field,
  Form,
  FormMessage,
  FormSection,
  Hint,
  Skeleton,
  Table,
  TableCell,
  TableRow,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../api.js";
import { useApi, useUser, type SessionUser } from "../auth/session.js";
import { LinkBox } from "./LinkBox.js";
import { SectionFailed } from "./SectionFailed.js";

function usersQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ["admin", "users"],
    queryFn: () => api.admin.listUsers(),
    retry: false,
  });
}

type View = { name: "menu" } | { name: "link"; url: string } | { name: "delete" };

interface UserActionsProps {
  person: SessionUser;
  /** The row goes with the person, taking this button and the place to return focus to. */
  onRemoved: () => void;
}

function UserActions({ person, onRemoved }: UserActionsProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState<View>({ name: "menu" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [typedEmail, setTypedEmail] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: usersQuery(api).queryKey });

  function close() {
    setIsOpen(false);
    setView({ name: "menu" });
    setMessage(undefined);
    setTypedEmail("");
  }

  /** Someone else may have deleted this person, and then the list is what is wrong. */
  async function act(run: () => Promise<void>, failure: string) {
    // A second reset link would cancel the first, and the answers could arrive either way round.
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      await run();
    } catch (error) {
      if (error instanceof ORPCError && error.code === "USER_NOT_FOUND") {
        close();
        onRemoved();
        await refresh();
      } else {
        setMessage(failure);
      }
    } finally {
      setBusy(false);
    }
  }

  const isAdmin = person.role === "admin";
  const matches = typedEmail.trim().toLowerCase() === person.email.toLowerCase();

  return (
    <>
      <Button
        ref={button}
        aria-label={t("admin.actionsFor", { name: person.name })}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        {t("admin.actions")}
      </Button>
      <Dialog
        title={
          view.name === "delete"
            ? t("admin.deleteTitle", { name: person.name })
            : view.name === "link"
              ? t("admin.linkTitleReset")
              : person.name
        }
        open={isOpen}
        onOpenChange={(next) => {
          // Open until the request ends, as that is where its result is shown.
          if (!next && !busy) close();
        }}
        returnFocus={button}
      >
        {view.name === "menu" ? (
          <DialogList>
            <DialogListButton
              aria-disabled={busy || undefined}
              onClick={() => {
                void act(async () => {
                  await api.admin.setUserRole({
                    userId: person.id,
                    role: isAdmin ? "member" : "admin",
                  });
                  await refresh();
                  close();
                }, t("admin.actionFailed"));
              }}
            >
              {t(isAdmin ? "admin.makeMember" : "admin.makeAdmin")}
            </DialogListButton>
            <DialogListButton
              aria-disabled={busy || undefined}
              onClick={() => {
                void act(async () => {
                  const { url } = await api.admin.createResetLink({ userId: person.id });
                  setView({ name: "link", url });
                }, t("admin.linkFailed"));
              }}
            >
              {t("admin.resetLink")}
            </DialogListButton>
            <DialogListButton
              aria-disabled={busy || undefined}
              onClick={() => {
                if (busy) return;
                setMessage(undefined);
                setView({ name: "delete" });
              }}
            >
              {t("admin.delete")}
            </DialogListButton>
          </DialogList>
        ) : null}
        {view.name === "link" ? <LinkBox url={view.url} note={t("admin.linkOnceReset")} /> : null}
        {view.name === "delete" ? (
          <Form
            onSubmit={(event) => {
              event.preventDefault();
              if (!matches || busy) return;
              void act(async () => {
                await api.admin.deleteUser({ userId: person.id });
                onRemoved();
                await refresh();
              }, t("admin.deleteFailed"));
            }}
          >
            <Hint>{t("admin.deleteWarning")}</Hint>
            <Field
              label={t("admin.deleteLabel")}
              value={typedEmail}
              autoComplete="off"
              autoFocus
              onChange={(event) => {
                setTypedEmail(event.target.value);
              }}
            />
            <Button type="submit" variant="danger" disabled={!matches} busy={busy}>
              {t("admin.delete")}
            </Button>
          </Form>
        ) : null}
        <FormMessage>{message}</FormMessage>
        <DialogActions>
          <Button busy={busy} onClick={close}>
            {t("admin.close")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export function Users() {
  const { t } = useTranslation();
  const { api } = useApi();
  const self = useUser();
  const users = useQuery(usersQuery(api));
  const list = useRef<HTMLDivElement>(null);
  const focusList = () => {
    list.current?.focus();
  };

  return (
    <FormSection title={t("admin.users")}>
      {users.isError ? <SectionFailed onRetry={() => void users.refetch()} /> : null}
      {users.isPending ? <Skeleton rows={3} /> : null}
      {users.data ? (
        <div ref={list} tabIndex={-1}>
          <Table
            columns={[t("admin.name"), t("admin.email"), t("admin.role"), t("admin.actionsColumn")]}
          >
            {users.data.users.map((person) => (
              <TableRow key={person.id}>
                <TableCell title={person.name}>{person.name}</TableCell>
                <TableCell title={person.email}>{person.email}</TableCell>
                <TableCell>
                  {t(person.role === "admin" ? "admin.roleAdmin" : "admin.roleMember")}
                </TableCell>
                <TableCell>
                  {person.id === self.id ? (
                    t("admin.thisIsYou")
                  ) : (
                    <UserActions person={person} onRemoved={focusList} />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </Table>
        </div>
      ) : null}
    </FormSection>
  );
}
