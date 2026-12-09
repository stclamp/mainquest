import type { FailedJobItem } from "@mainquest/contracts";
import { FAILED_JOBS_LIMIT } from "@mainquest/contracts";
import {
  Button,
  FormMessage,
  HiddenStatus,
  JobRow,
  MutedText,
  SettingRowNote,
  SettingRows,
  Skeleton,
  SmallText,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../api.js";
import { useApi, useUser } from "../auth/session.js";
import { NotFound } from "../screens/NotFound.js";
import { SettingsPage } from "../settings/SettingsPage.js";
import { SectionFailed } from "./SectionFailed.js";

// Often enough to see a stuck queue move, rare enough to cost nothing while the section is open.
const REFRESH_MS = 10_000;
// A quick answer never flashes a placeholder.
const SKELETON_DELAY_MS = 200;

const JOB_NAMES = {
  "library.sync": "jobs.sync",
  "library.syncAll": "jobs.syncAll",
  "library.match": "jobs.match",
  "library.covers": "jobs.covers",
  "maintenance.cleanup": "jobs.cleanup",
  "maintenance.backup": "jobs.backup",
  "data.import": "jobs.import",
} as const;

function jobsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ["admin", "jobs"],
    queryFn: () => api.admin.jobs.summary(),
    refetchInterval: REFRESH_MS,
    retry: false,
  });
}

function useDelayed(ms: number) {
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLate(true);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [ms]);
  return isLate;
}

function useJobName() {
  const { t } = useTranslation();
  return (job: FailedJobItem) => {
    const key = (JOB_NAMES as Record<string, (typeof JOB_NAMES)[keyof typeof JOB_NAMES]>)[job.type];
    // A type from a newer version of the server still gets a row, under its own name.
    return key ? t(key, { name: job.userName ?? "" }) : job.type;
  };
}

interface FailedRowProps {
  job: FailedJobItem;
  onRetried: () => Promise<void>;
}

function FailedRow({ job, onRetried }: FailedRowProps) {
  const { t, i18n } = useTranslation();
  const { api } = useApi();
  const nameOf = useJobName();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = nameOf(job);
  const when = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(job.failedAt));

  async function retry() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.admin.jobs.retry({ id: job.id });
    } catch (error) {
      // Already retried, say from another tab: the job is queued, which is what was asked.
      if (!(error instanceof ORPCError && error.code === "NOT_FAILED")) {
        setFailed(true);
        setBusy(false);
        return;
      }
    }
    await onRetried();
    // The row normally leaves with the refresh; if the refresh failed, it must not stay busy.
    setBusy(false);
  }

  return (
    <JobRow
      name={name}
      when={t("jobs.failedAt", { when })}
      error={job.error}
      moreLabel={t("jobs.showAll")}
      lessLabel={t("jobs.showLess")}
      action={
        <Button
          aria-label={t("jobs.retryLabel", { name })}
          busy={busy}
          onClick={() => void retry()}
        >
          {t("jobs.retry")}
        </Button>
      }
      message={<FormMessage>{failed ? t("jobs.retryFailed") : undefined}</FormMessage>}
    />
  );
}

function JobsSection() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const jobs = useQuery(jobsQuery(api));
  const isLate = useDelayed(SKELETON_DELAY_MS);
  const [announcement, setAnnouncement] = useState<string>();
  const list = useRef<HTMLUListElement>(null);

  async function afterRetry() {
    await queryClient.invalidateQueries({ queryKey: jobsQuery(api).queryKey });
    // Emptied first, so that a second retry is read out too and not taken for no change.
    setAnnouncement(undefined);
    requestAnimationFrame(() => {
      setAnnouncement(t("jobs.queuedAgain"));
    });
    // The pressed button left with its row; focus stays in the list instead of the page.
    list.current?.focus();
  }

  const failed = jobs.data?.failed ?? [];

  return (
    <SettingsPage title={t("settings.jobs")}>
      <HiddenStatus>{announcement}</HiddenStatus>
      {jobs.data ? (
        <>
          <SettingRows ref={list} tabIndex={-1}>
            <SettingRowNote>
              <MutedText>
                {t("jobs.counts", { queued: jobs.data.queued, running: jobs.data.running })}
              </MutedText>
            </SettingRowNote>
            {failed.length === 0 ? (
              <SettingRowNote>
                <MutedText>{t("jobs.noFailed")}</MutedText>
              </SettingRowNote>
            ) : (
              failed.map((job) => (
                // Keyed by the failure too: a job that fails again is a new row, folded and idle.
                <FailedRow key={`${job.id}:${job.failedAt}`} job={job} onRetried={afterRetry} />
              ))
            )}
          </SettingRows>
          {failed.length >= FAILED_JOBS_LIMIT ? (
            <SmallText>{t("jobs.limited", { count: FAILED_JOBS_LIMIT })}</SmallText>
          ) : null}
        </>
      ) : jobs.isError ? (
        // Only when nothing was shown yet: a failed refresh keeps the list that is on screen.
        <SectionFailed onRetry={() => void jobs.refetch()} />
      ) : isLate ? (
        <Skeleton rows={3} />
      ) : null}
    </SettingsPage>
  );
}

export function Jobs() {
  const { role } = useUser();

  // A member has no reason to know this section exists.
  return role === "admin" ? <JobsSection /> : <NotFound />;
}
