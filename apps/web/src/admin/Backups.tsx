import { BACKUPS_KEPT } from "@mainquest/contracts";
import type { BackupItem } from "@mainquest/contracts";
import {
  Button,
  FormMessage,
  SettingRow,
  SettingRowNote,
  SettingRows,
  SettingRowText,
  Skeleton,
  SmallText,
  TextLink,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../api.js";
import { useApi, useUser } from "../auth/session.js";
import { NotFound } from "../screens/NotFound.js";
import { SettingsPage } from "../settings/SettingsPage.js";
import { SectionFailed } from "./SectionFailed.js";

// A copy of a small database takes a moment, so the list is asked again soon after.
const WAITING_MS = 2000;

function backupsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ["admin", "backups"],
    queryFn: () => api.admin.backups.list(),
    refetchInterval: (query) => (query.state.data?.running ? WAITING_MS : false),
    retry: false,
  });
}

const KIND_TEXT = {
  manual: "backups.manual",
  cli: "backups.cli",
  migration: "backups.migration",
} as const;

const UNITS = ["kilobyte", "megabyte", "gigabyte"] as const;

/** A size the way people say it, with one decimal and the separator of the language. */
function formatSize(bytes: number, language: string): string {
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return new Intl.NumberFormat(language, {
    style: "unit",
    unit: UNITS[unit],
    maximumFractionDigits: 1,
  }).format(value);
}

function BackupRow({ backup }: { backup: BackupItem }) {
  const { t, i18n } = useTranslation();
  const when = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(backup.createdAt));

  return (
    <SettingRow
      label={when}
      value={
        <SettingRowText>
          {t(KIND_TEXT[backup.kind])} · {formatSize(backup.bytes, i18n.language)}
        </SettingRowText>
      }
      actions={
        <TextLink
          href={`/api/admin/backups/${encodeURIComponent(backup.name)}`}
          download
          aria-label={t("backups.downloadLabel", { when })}
        >
          {t("backups.download")}
        </TextLink>
      }
    />
  );
}

function BackupsSection() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const backups = useQuery(backupsQuery(api));
  const [isAsking, setIsAsking] = useState(false);
  const [message, setMessage] = useState<string>();
  const isRunning = backups.data?.running ?? false;

  async function create() {
    if (isAsking || isRunning) return;
    setIsAsking(true);
    setMessage(undefined);
    try {
      await api.admin.backups.create();
    } catch (error) {
      // Already on its way, say from another tab: the list shows it now.
      if (!(error instanceof ORPCError && error.code === "BACKUP_RUNNING")) {
        setMessage(t("admin.actionFailed"));
      }
    }
    await queryClient.invalidateQueries({ queryKey: backupsQuery(api).queryKey });
    setIsAsking(false);
  }

  return (
    <SettingsPage
      title={t("settings.backups")}
      action={
        <Button variant="main" busy={isAsking || isRunning} onClick={() => void create()}>
          {t("backups.create")}
        </Button>
      }
    >
      {backups.data ? (
        <>
          <SettingRows aria-busy={isRunning || undefined}>
            {isRunning ? (
              <SettingRowNote>
                <SettingRowText>{t("backups.running")}</SettingRowText>
              </SettingRowNote>
            ) : backups.data.failed === null ? null : (
              <SettingRowNote>
                <FormMessage>{t("backups.failed", { reason: backups.data.failed })}</FormMessage>
              </SettingRowNote>
            )}
            {backups.data.backups.length === 0 && !isRunning ? (
              <SettingRowNote>
                <SettingRowText>{t("backups.none")}</SettingRowText>
              </SettingRowNote>
            ) : (
              backups.data.backups.map((backup) => <BackupRow key={backup.name} backup={backup} />)
            )}
          </SettingRows>
          <SmallText>{t("backups.kept", { count: BACKUPS_KEPT })}</SmallText>
        </>
      ) : backups.isError ? (
        <SectionFailed onRetry={() => void backups.refetch()} />
      ) : (
        <Skeleton rows={3} />
      )}
      <FormMessage>{message}</FormMessage>
    </SettingsPage>
  );
}

export function Backups() {
  const { role } = useUser();

  // A member has no reason to know this section exists.
  return role === "admin" ? <BackupsSection /> : <NotFound />;
}
