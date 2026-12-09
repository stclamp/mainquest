import { IMPORT_MAX_BYTES, importRefusalSchema } from "@mainquest/contracts";
import type { ImportRefusal, ImportStatus } from "@mainquest/contracts";
import {
  Button,
  Dialog,
  DialogActions,
  FormMessage,
  HiddenStatus,
  NameList,
  SettingRow,
  SettingRows,
  SettingRowText,
  Skeleton,
  TextButton,
  TextLink,
} from "@mainquest/ui";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../api.js";
import { useApi } from "../auth/session.js";
import { SectionFailed } from "../admin/SectionFailed.js";
import { CatalogNotConfigured } from "../search/CatalogNotice.js";
import { SettingsPage } from "./SettingsPage.js";

// Often enough for the count to move while games come in, and only while they do.
const PROGRESS_MS = 2000;

function importQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ["data", "import"],
    queryFn: () => api.data.importStatus(),
    refetchInterval: (query) =>
      query.state.data?.import?.status === "running" ? PROGRESS_MS : false,
    retry: false,
  });
}

type UploadFailure = ImportRefusal | "network";

async function upload(file: File): Promise<{ import: ImportStatus } | UploadFailure> {
  const body = new FormData();
  body.set("file", file);
  let response: Response;
  try {
    response = await fetch("/api/data/import", { method: "POST", body });
  } catch {
    return "network";
  }
  const answer = (await response.json().catch(() => ({}))) as { code?: unknown };
  if (response.ok) return answer as { import: ImportStatus };
  const code = importRefusalSchema.safeParse(answer.code);
  return code.success ? code.data : "network";
}

/** How an import ended, in the words the row shows. */
function useOutcomeText() {
  const { t, i18n } = useTranslation();
  return (status: ImportStatus): string => {
    if (status.status === "failed") {
      return t("data.failed", { reason: t(failureText(status.error)) });
    }
    const day = new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long" }).format(
      new Date(status.finishedAt ?? status.createdAt),
    );
    const done = t("data.done", { day, count: status.imported });
    return status.missing.length === 0
      ? done
      : `${done}. ${t("data.missing", { count: status.missing.length })}`;
  };
}

/**
 * Read out at every tenth of the way, so that a long import isn't a stream of numbers, and once
 * more when it ends, however it ends.
 */
function useProgressAnnouncement(status: ImportStatus | null | undefined): string | undefined {
  const { t } = useTranslation();
  const outcome = useOutcomeText();
  const [said, setSaid] = useState<string>();
  const step = useRef<number>(-1);

  useEffect(() => {
    if (status?.status !== "running") {
      // Only an import seen running here ends here: an old result is no news.
      if (step.current !== -1 && status) setSaid(outcome(status));
      step.current = -1;
      return;
    }
    const next = status.total === 0 ? 0 : Math.floor((status.done / status.total) * 10);
    if (next === step.current) return;
    step.current = next;
    setSaid(t("data.progress", { done: status.done, count: status.total }));
  }, [status, t, outcome]);

  return said;
}

function MissingGames({ names }: { names: string[] }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  return (
    <>
      {t("data.missing", { count: names.length })}{" "}
      <TextButton
        ref={button}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        {t("data.showMissing")}
      </TextButton>
      <Dialog
        title={t("data.missingTitle")}
        open={isOpen}
        onOpenChange={setIsOpen}
        returnFocus={button}
      >
        <NameList names={names} />
        <DialogActions>
          <Button
            autoFocus
            onClick={() => {
              setIsOpen(false);
            }}
          >
            {t("data.close")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

const FAILURES = {
  catalog_unconfigured: "data.failure.catalog_unconfigured",
  catalog_unavailable: "data.failure.catalog_unavailable",
  library_not_empty: "data.failure.library_not_empty",
  file_missing: "data.failure.file_missing",
  unknown: "data.failure.unknown",
} as const;

/** A reason from a newer server, which this one doesn't know, reads as a plain failure. */
function failureText(error: string | null) {
  return error !== null && error in FAILURES
    ? FAILURES[error as keyof typeof FAILURES]
    : FAILURES.unknown;
}

function ImportState({ status }: { status: ImportStatus | null }) {
  const { t, i18n } = useTranslation();
  if (status === null) return <SettingRowText>{t("data.importNote")}</SettingRowText>;
  if (status.status === "running") {
    return (
      <SettingRowText>
        {t("data.progress", { done: status.done, count: status.total })}
      </SettingRowText>
    );
  }
  if (status.status === "failed") {
    return (
      <SettingRowText>{t("data.failed", { reason: t(failureText(status.error)) })}</SettingRowText>
    );
  }
  const day = new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long" }).format(
    new Date(status.finishedAt ?? status.createdAt),
  );
  return (
    <SettingRowText>
      {t("data.done", { day, count: status.imported })}
      {status.missing.length > 0 ? (
        <>
          {". "}
          <MissingGames names={status.missing} />
        </>
      ) : null}
    </SettingRowText>
  );
}

interface ImportRowProps {
  onMessage: (message: ReactNode) => void;
}

function ImportRow({ onMessage: setMessage }: ImportRowProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const state = useQuery(importQuery(api));
  const input = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const status = state.data?.import;

  async function send(file: File) {
    setMessage(undefined);
    if (file.size > IMPORT_MAX_BYTES) {
      setMessage(t("data.refusal.too_large"));
      return;
    }
    setIsUploading(true);
    const result = await upload(file);
    setIsUploading(false);
    if (typeof result === "object") {
      queryClient.setQueryData(importQuery(api).queryKey, result);
      return;
    }
    if (result === "import_running") {
      await queryClient.invalidateQueries({ queryKey: importQuery(api).queryKey });
      return;
    }
    setMessage(
      result === "catalog_unconfigured" ? <CatalogNotConfigured /> : t(`data.refusal.${result}`),
    );
  }

  let value: ReactNode;
  if (status !== undefined) value = <ImportState status={status} />;
  else if (state.isError) value = <SectionFailed onRetry={() => void state.refetch()} />;
  else value = <Skeleton rows={1} />;

  const isRunning = status?.status === "running";

  return (
    <SettingRow
      label={t("data.import")}
      value={value}
      actions={
        isRunning || status === undefined ? null : (
          <>
            <TextButton
              aria-disabled={isUploading || undefined}
              onClick={() => {
                if (!isUploading) input.current?.click();
              }}
            >
              {isUploading ? t("data.uploading") : t("data.chooseFile")}
            </TextButton>
            <input
              ref={input}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                // Emptied, so that choosing the same file again after a refusal still counts.
                event.target.value = "";
                if (file) void send(file);
              }}
            />
          </>
        )
      }
    />
  );
}

export function DataSettings() {
  const { t } = useTranslation();
  const { api } = useApi();
  const [message, setMessage] = useState<ReactNode>();
  // Shares the row's query, so this asks the server nothing more.
  const announcement = useProgressAnnouncement(useQuery(importQuery(api)).data?.import);

  return (
    <SettingsPage title={t("settings.data")}>
      <SettingRows>
        <SettingRow
          label={t("data.exportJson")}
          value={<SettingRowText>{t("data.exportJsonNote")}</SettingRowText>}
          actions={
            <TextLink href="/api/data/export.json" download>
              {t("data.download")}
            </TextLink>
          }
        />
        <SettingRow
          label={t("data.exportCsv")}
          value={<SettingRowText>{t("data.exportCsvNote")}</SettingRowText>}
          actions={
            <TextLink href="/api/data/export.zip" download>
              {t("data.download")}
            </TextLink>
          }
        />
        <ImportRow onMessage={setMessage} />
      </SettingRows>
      <FormMessage>{message}</FormMessage>
      <HiddenStatus>{announcement}</HiddenStatus>
    </SettingsPage>
  );
}
