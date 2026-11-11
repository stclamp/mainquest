import type { ConnectionCard, ConnectionItem } from "@mainquest/contracts";
import { PROFILE_INPUT_MAX_LENGTH } from "@mainquest/contracts";
import { parseSteamProfile } from "@mainquest/domain";
import {
  Button,
  ConnectionsColumn,
  Dialog,
  DialogActions,
  Field,
  Form,
  FormMessage,
  HiddenStatus,
  Hint,
  MutedText,
  PanelMessage,
  ProfileLine,
  ProfilePicture,
  Progress,
  ProgressText,
  RowLines,
  SectionTitle,
  SettingRow,
  SettingRows,
  Skeleton,
  TextButton,
} from "@mainquest/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApi, useUser } from "../auth/session.js";
import { SectionFailed } from "../admin/SectionFailed.js";
import { connectionsOptions, isImporting, setConnection } from "../connections/queries.js";
import { formatDay, formatSyncedAt } from "../connections/format.js";
import { reloadListsNextTime } from "../library/queries.js";
import { TextRouterLink } from "../shell/links.js";
import { useDelayed } from "../shell/useDelayed.js";
import { Page } from "./Page.js";

// A quick answer never flashes a placeholder.
const SKELETON_DELAY_MS = 200;

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function ConnectForm({ notFound }: { notFound: boolean }) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [profile, setProfile] = useState("");
  const [error, setError] = useState<string>();
  const field = useRef<HTMLFormElement>(null);
  const connect = useMutation({
    mutationFn: (value: string) =>
      api.connections.connect({ provider: "steam", profile: value, timeZone: browserTimeZone() }),
    onSuccess: (connection) => {
      setConnection(queryClient, connection);
      reloadListsNextTime(queryClient);
      void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
    },
  });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // Checked here first, so that a typo costs no trip to Steam.
    if (!parseSteamProfile(profile)) {
      setError(t("connections.profileInvalid"));
      field.current?.querySelector("input")?.focus();
      return;
    }
    setError(undefined);
    connect.mutate(profile);
  }

  return (
    <Form ref={field} onSubmit={submit}>
      {notFound ? <p role="status">{t("connections.notFound")}</p> : null}
      <Field
        label={t("connections.profileLabel")}
        value={profile}
        error={error}
        maxLength={PROFILE_INPUT_MAX_LENGTH}
        autoComplete="off"
        spellCheck={false}
        inputMode="url"
        placeholder="steamcommunity.com/id/…"
        onChange={({ target }) => {
          setProfile(target.value);
        }}
      />
      <Hint>{t("connections.profileHint")}</Hint>
      <Button type="submit" variant="main" busy={connect.isPending}>
        {t("connections.connect")}
      </Button>
      <FormMessage>{connect.isError ? t("connections.failed") : null}</FormMessage>
    </Form>
  );
}

function DisconnectDialog({
  connectionId,
  open,
  onOpenChange,
  returnFocus,
}: {
  connectionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: React.RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const disconnect = useMutation({
    mutationFn: () => api.connections.disconnect({ id: connectionId }),
    onSuccess: () => {
      onOpenChange(false);
      setConnection(queryClient, null);
      void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
    },
  });

  return (
    <Dialog
      title={t("connections.disconnectTitle")}
      open={open}
      onOpenChange={(next) => {
        // The answer decides what the window shows next, so it stays open until then.
        if (!disconnect.isPending) onOpenChange(next);
      }}
      returnFocus={returnFocus}
    >
      <MutedText>{t("connections.disconnectHint")}</MutedText>
      <PanelMessage>{disconnect.isError ? t("connections.failed") : null}</PanelMessage>
      <DialogActions>
        <Button
          variant="main"
          busy={disconnect.isPending}
          onClick={() => {
            disconnect.mutate();
          }}
        >
          {t("connections.disconnect")}
        </Button>
        <Button
          onClick={() => {
            onOpenChange(false);
          }}
        >
          {t("connections.cancel")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function gamesText(t: ReturnType<typeof useTranslation>["t"], connection: ConnectionItem) {
  const { status, progress, gameCount, unmatchedCount } = connection;
  if (status === "private") return t("connections.private");
  if (status === "unavailable") return t("connections.unavailable");
  if (progress) {
    return progress.total === 0
      ? t("connections.starting")
      : t("connections.importing", { done: progress.done, total: progress.total });
  }
  if (gameCount === 0 && unmatchedCount === 0) return t("connections.noGames");
  return t("connections.inCollection", { count: gameCount });
}

function ConnectedSteam({ connection }: { connection: ConnectionItem }) {
  const { t, i18n } = useTranslation();
  const { api, queryClient } = useApi();
  const [isAsking, setIsAsking] = useState(false);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const sync = useMutation({
    mutationFn: () => api.connections.sync({ id: connection.id }),
    onSuccess: (updated) => {
      setConnection(queryClient, updated);
      void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
    },
  });
  const importing = isImporting(connection);
  // Steam sends the name a few seconds after connecting; until then the raw
  // link would show, with its "h" as the picture letter.
  const name = connection.displayName ?? t("connections.unnamedProfile");
  const text = gamesText(t, connection);
  const updated = [
    connection.syncedAt === null
      ? t("connections.neverSynced")
      : formatSyncedAt(t, i18n.language, connection.syncedAt),
    ...(connection.firstSnapshotDate === null
      ? []
      : [
          t("connections.historySince", {
            date: formatDay(i18n.language, connection.firstSnapshotDate),
          }),
        ]),
  ].join(" · ");

  return (
    <>
      <SettingRows>
        <SettingRow
          label={t("connections.profile")}
          value={
            <ProfileLine
              picture={
                <ProfilePicture
                  src={connection.avatarUrl}
                  name={connection.displayName ?? t("connections.steam")}
                />
              }
              name={name}
            />
          }
          actions={
            <TextButton
              ref={disconnectButton}
              onClick={() => {
                setIsAsking(true);
              }}
            >
              {t("connections.disconnect")}
            </TextButton>
          }
        />
        <SettingRow
          label={t("connections.games")}
          value={
            connection.progress && connection.progress.total > 0 ? (
              <ProgressText
                progress={
                  <Progress
                    label={t("connections.importingLabel", {
                      done: connection.progress.done,
                      total: connection.progress.total,
                    })}
                    value={connection.progress.done}
                    max={connection.progress.total}
                  />
                }
              >
                {text}
              </ProgressText>
            ) : connection.unmatchedCount > 0 ? (
              <RowLines>
                <span>{text}</span>
                <TextRouterLink to="/connections/unmatched">
                  {t("connections.notInCatalog", { count: connection.unmatchedCount })}
                </TextRouterLink>
              </RowLines>
            ) : (
              <span>{text}</span>
            )
          }
          actions={
            <TextButton
              aria-disabled={importing || sync.isPending || undefined}
              onClick={() => {
                if (!importing && !sync.isPending) sync.mutate();
              }}
            >
              {connection.status === "private" || connection.status === "not_found"
                ? t("connections.checkAgain")
                : t("connections.syncNow")}
            </TextButton>
          }
        />
        {/* Wraps rather than cuts: the date of the history is the part worth reading. */}
        <SettingRow label={t("connections.updated")} value={<span>{updated}</span>} />
      </SettingRows>
      <FormMessage>{sync.isError ? t("connections.failed") : null}</FormMessage>
      <DisconnectDialog
        connectionId={connection.id}
        open={isAsking}
        onOpenChange={setIsAsking}
        returnFocus={disconnectButton}
      />
    </>
  );
}

/** Says out loud what changed, not every count on the way. */
function useStatusAnnouncement(connection: ConnectionItem | null) {
  const { t } = useTranslation();
  const [message, setMessage] = useState<string>();
  const before = useRef(connection?.status);

  useEffect(() => {
    const was = before.current;
    const now = connection?.status;
    before.current = now;
    if (was === now) return;
    if (now === "pending") setMessage(t("connections.connected"));
    else if (now === "ok" && (was === "syncing" || was === "pending")) {
      setMessage(t("connections.importDone"));
    } else if (now === "private") setMessage(t("connections.private"));
    else if (now === "unavailable") setMessage(t("connections.unavailable"));
    else if (now === undefined && was !== undefined) setMessage(t("connections.disconnected"));
  }, [connection?.status, t]);

  return message;
}

function SteamCard({ card }: { card: ConnectionCard }) {
  const { t } = useTranslation();
  const user = useUser();
  const titleId = useId();
  const { connection } = card;
  const announcement = useStatusAnnouncement(connection);

  return (
    <section aria-labelledby={titleId}>
      <SectionTitle id={titleId}>{t("connections.steam")}</SectionTitle>
      {!card.available ? (
        <>
          <p>{t("connections.noKey")}</p>
          {user.role === "admin" ? (
            <TextRouterLink to="/settings/keys">{t("connections.noKeyLink")}</TextRouterLink>
          ) : null}
        </>
      ) : connection === null || connection.status === "not_found" ? (
        <ConnectForm notFound={connection?.status === "not_found"} />
      ) : (
        <ConnectedSteam connection={connection} />
      )}
      <HiddenStatus>{announcement}</HiddenStatus>
    </section>
  );
}

export function Connections() {
  const { t } = useTranslation();
  const { api } = useApi();
  const list = useQuery(connectionsOptions(api));
  const showSkeleton = useDelayed(list.isPending, SKELETON_DELAY_MS);
  const storedZone = list.data?.timeZone;

  // The day a snapshot of hours belongs to is the person's day, so the server needs the zone.
  useEffect(() => {
    if (storedZone === undefined) return;
    const zone = browserTimeZone();
    if (zone && zone !== storedZone) void api.connections.setTimeZone({ timeZone: zone });
  }, [api, storedZone]);

  return (
    <Page title={t("connections.title")}>
      <ConnectionsColumn>
        {list.isPending && showSkeleton ? <Skeleton rows={3} /> : null}
        {list.isError && !list.data ? <SectionFailed onRetry={() => void list.refetch()} /> : null}
        {list.data?.cards.map((card) => (
          <SteamCard key={card.provider} card={card} />
        ))}
      </ConnectionsColumn>
    </Page>
  );
}
