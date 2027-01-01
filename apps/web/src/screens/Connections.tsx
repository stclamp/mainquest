import type {
  ConnectionCard,
  ConnectionItem,
  ConnectionProvider,
  ProfileProvider,
} from "@mainquest/contracts";
import { PROFILE_INPUT_MAX_LENGTH } from "@mainquest/contracts";
import { parseGamertag, parsePsnId, parseSteamProfile } from "@mainquest/domain";
import {
  BelowRows,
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
import { ORPCError } from "@orpc/client";
import type { TFunction } from "i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApi, useUser } from "../auth/session.js";
import { SectionFailed } from "../admin/SectionFailed.js";
import { connectionsOptions, isImporting, setConnection } from "../connections/queries.js";
import { EpicSignIn } from "../connections/EpicSignIn.js";
import {
  browserTimeZone,
  formatDay,
  formatNextSync,
  formatSyncedAt,
} from "../connections/format.js";
import { reloadListsNextTime } from "../library/queries.js";
import { TextRouterLink } from "../shell/links.js";
import { useDelayed } from "../shell/useDelayed.js";
import { Page } from "./Page.js";

// A quick answer never flashes a placeholder.
const SKELETON_DELAY_MS = 200;

// PSN caps an Online ID at 16 characters, and a gamertag is 15 with up to five more for its
// number, so a longer one is a mistake to show, not to send.
const NAME_MAX_LENGTH = { steam: PROFILE_INPUT_MAX_LENGTH, psn: 16, xbox: 20 } as const;

const isTooSoon = (error: unknown) => error instanceof ORPCError && error.code === "TOO_SOON";

function isProfile(provider: ProfileProvider, text: string): boolean {
  if (provider === "steam") return parseSteamProfile(text) !== undefined;
  return (provider === "psn" ? parsePsnId(text) : parseGamertag(text)) !== undefined;
}

function ConnectForm({ provider, notFound }: { provider: ProfileProvider; notFound: boolean }) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [profile, setProfile] = useState("");
  const [error, setError] = useState<string>();
  const field = useRef<HTMLFormElement>(null);
  const context = { context: provider };
  const connect = useMutation({
    mutationFn: (value: string) =>
      api.connections.connect({ provider, profile: value, timeZone: browserTimeZone() }),
    onSuccess: (connection) => {
      setConnection(queryClient, provider, connection);
      reloadListsNextTime(queryClient);
      void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
    },
  });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // Checked here first, so that a typo costs no trip to the service.
    if (!isProfile(provider, profile)) {
      setError(t("connections.profileInvalid", context));
      field.current?.querySelector("input")?.focus();
      return;
    }
    setError(undefined);
    connect.mutate(profile);
  }

  return (
    <Form ref={field} onSubmit={submit}>
      {notFound ? <p role="status">{t("connections.notFound", context)}</p> : null}
      <Field
        label={t("connections.profileLabel", context)}
        value={profile}
        error={error}
        // A few over the limit, so that the message says why rather than the field going quiet.
        maxLength={provider === "steam" ? PROFILE_INPUT_MAX_LENGTH : NAME_MAX_LENGTH[provider] + 8}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        inputMode={provider === "steam" ? "url" : "text"}
        placeholder={provider === "steam" ? "steamcommunity.com/id/…" : undefined}
        onChange={({ target }) => {
          setProfile(target.value);
        }}
      />
      <Hint>{t("connections.profileHint", context)}</Hint>
      <Button type="submit" variant="main" busy={connect.isPending}>
        {t("connections.connect")}
      </Button>
      <FormMessage>{connect.isError ? t("connections.failed") : null}</FormMessage>
    </Form>
  );
}

function DisconnectDialog({
  provider,
  connectionId,
  open,
  onOpenChange,
  returnFocus,
}: {
  provider: ConnectionProvider;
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
      setConnection(queryClient, provider, null);
      void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
    },
  });

  return (
    <Dialog
      title={t("connections.disconnectTitle", { context: provider })}
      open={open}
      onOpenChange={(next) => {
        // The answer decides what the window shows next, so it stays open until then.
        if (!disconnect.isPending) onOpenChange(next);
      }}
      returnFocus={returnFocus}
    >
      <MutedText>{t("connections.disconnectHint", { context: provider })}</MutedText>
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

function gamesText(t: TFunction, provider: ConnectionProvider, connection: ConnectionItem) {
  const { status, progress, gameCount, unmatchedCount } = connection;
  const context = { context: provider };
  if (status === "private") return t("connections.private", context);
  if (status === "unavailable") return t("connections.unavailable", context);
  if (status === "key_expired") return t("connections.keyExpired", context);
  if (status === "signed_out") {
    return t(connection.signInDisabled ? "connections.signInDisabled" : "connections.signedOut");
  }
  if (progress) {
    return progress.total === 0
      ? t("connections.starting", context)
      : t("connections.importing", { done: progress.done, total: progress.total });
  }
  if (gameCount === 0 && unmatchedCount === 0) return t("connections.noGames", context);
  return t("connections.inCollection", { count: gameCount });
}

function ConnectedAccount({
  provider,
  connection,
}: {
  provider: ConnectionProvider;
  connection: ConnectionItem;
}) {
  const { t, i18n } = useTranslation();
  const { api, queryClient } = useApi();
  const user = useUser();
  const [isAsking, setIsAsking] = useState(false);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const waitId = useId();
  const sync = useMutation({
    mutationFn: () => api.connections.sync({ id: connection.id }),
    onSuccess: (updated) => {
      setConnection(queryClient, provider, updated);
      void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
    },
    // The card was out of date: a sync ran meanwhile, and the fresh card says when the next opens.
    onError: (error) => {
      if (isTooSoon(error)) {
        void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
      }
    },
  });
  const importing = isImporting(connection);
  const expired = connection.status === "key_expired";
  const signedOut = connection.status === "signed_out";
  // All but Steam allow one sync a day; the button says when the next one opens.
  const wait =
    connection.nextSyncAt === null
      ? undefined
      : t("connections.nextSync", {
          when: formatNextSync(t, i18n.language, connection.nextSyncAt),
        });
  const blocked = importing || sync.isPending || expired || wait !== undefined;
  // The service sends the name a few seconds after connecting; until then the raw
  // input would show, with its first letter as the picture.
  const name = connection.displayName ?? t("connections.unnamedProfile", { context: provider });
  const text = gamesText(t, provider, connection);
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
                  name={connection.displayName ?? t(`connections.${provider}`)}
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
            ) : expired && user.role === "admin" ? (
              <RowLines>
                <span>{text}</span>
                <TextRouterLink to="/settings/keys">{t("connections.noKeyLink")}</TextRouterLink>
              </RowLines>
            ) : connection.unmatchedCount > 0 || wait !== undefined ? (
              <RowLines>
                <span>{text}</span>
                {connection.unmatchedCount > 0 ? (
                  <TextRouterLink
                    to="/connections/unmatched"
                    search={provider === "steam" ? {} : { source: provider }}
                  >
                    {t("connections.notInCatalog", { count: connection.unmatchedCount })}
                  </TextRouterLink>
                ) : null}
                {/* Under the count, not beside the button: on a phone it would squeeze the count. */}
                {wait === undefined ? null : (
                  <MutedText>
                    <span id={waitId}>{wait}</span>
                  </MutedText>
                )}
              </RowLines>
            ) : (
              <span>{text}</span>
            )
          }
          actions={
            // Nothing to sync until the person signs in again, with the form below.
            signedOut ? undefined : (
              <TextButton
                aria-disabled={blocked || undefined}
                aria-describedby={wait === undefined ? undefined : waitId}
                onClick={() => {
                  if (!blocked) sync.mutate();
                }}
              >
                {connection.status === "private" || connection.status === "not_found"
                  ? t("connections.checkAgain")
                  : t("connections.syncNow")}
              </TextButton>
            )
          }
        />
        {/* Wraps rather than cuts: the date of the history is the part worth reading. */}
        <SettingRow label={t("connections.updated")} value={<span>{updated}</span>} />
      </SettingRows>
      <FormMessage>
        {sync.isError && !isTooSoon(sync.error) ? t("connections.failed") : null}
      </FormMessage>
      {signedOut && !connection.signInDisabled ? (
        <BelowRows>
          <EpicSignIn />
        </BelowRows>
      ) : null}
      <DisconnectDialog
        provider={provider}
        connectionId={connection.id}
        open={isAsking}
        onOpenChange={setIsAsking}
        returnFocus={disconnectButton}
      />
    </>
  );
}

/** Says out loud what changed, not every count on the way. */
function useStatusAnnouncement(provider: ConnectionProvider, connection: ConnectionItem | null) {
  const { t } = useTranslation();
  const [message, setMessage] = useState<string>();
  const before = useRef(connection?.status);
  const disabled = connection?.signInDisabled ?? false;

  useEffect(() => {
    const was = before.current;
    const now = connection?.status;
    before.current = now;
    if (was === now) return;
    const context = { context: provider };
    if (now === "pending") setMessage(t("connections.connected", context));
    else if (now === "ok" && (was === "syncing" || was === "pending")) {
      setMessage(t("connections.importDone", context));
    } else if (now === "private") setMessage(t("connections.private", context));
    else if (now === "unavailable") setMessage(t("connections.unavailable", context));
    else if (now === "key_expired") setMessage(t("connections.keyExpired", context));
    else if (now === "signed_out") {
      setMessage(t(disabled ? "connections.signInDisabled" : "connections.signedOut"));
    } else if (now === undefined && was !== undefined) {
      setMessage(t("connections.disconnected", context));
    }
  }, [connection?.status, disabled, provider, t]);

  return message;
}

function ConnectionSection({ card }: { card: ConnectionCard }) {
  const { t } = useTranslation();
  const user = useUser();
  const titleId = useId();
  const { provider, connection } = card;
  const announcement = useStatusAnnouncement(provider, connection);

  return (
    <section aria-labelledby={titleId}>
      <SectionTitle id={titleId}>{t(`connections.${provider}`)}</SectionTitle>
      {!card.available ? (
        <>
          <p>{t("connections.noKey", { context: provider })}</p>
          {user.role === "admin" ? (
            <TextRouterLink to="/settings/keys">{t("connections.noKeyLink")}</TextRouterLink>
          ) : null}
        </>
      ) : connection === null || connection.status === "not_found" ? (
        provider === "epic" ? (
          <EpicSignIn />
        ) : (
          <ConnectForm provider={provider} notFound={connection?.status === "not_found"} />
        )
      ) : (
        <ConnectedAccount provider={provider} connection={connection} />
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
          <ConnectionSection key={card.provider} card={card} />
        ))}
      </ConnectionsColumn>
    </Page>
  );
}
