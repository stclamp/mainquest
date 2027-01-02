import type { ConnectionProvider } from "@mainquest/contracts";
import type { TFunction } from "i18next";

const DAY_MS = 24 * 60 * 60_000;

/** Whole hours, rounded down; under an hour, minutes. */
export function formatPlaytime(t: TFunction, minutes: number): string {
  return minutes < 60
    ? t("hours.minutes", { count: minutes })
    : t("hours.hours", { count: Math.floor(minutes / 60) });
}

/** A day of the calendar, `YYYY-MM-DD`, written the way the language writes dates. */
export function formatDay(language: string, day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, date)));
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** "Today at 04:00", and a full date for anything older: "yesterday" invites guessing. */
export function formatSyncedAt(t: TFunction, language: string, iso: string, now = new Date()) {
  const moment = new Date(iso);
  const time = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" }).format(
    moment,
  );
  if (sameDay(moment, now)) return t("connections.todayAt", { time });
  const date = new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(moment);
  return t("connections.dateAt", { date, time });
}

/** "yesterday", "3 days ago", and a date once it is more than a week back. */
export function formatPlayedAt(language: string, iso: string, now = new Date()): string {
  const moment = new Date(iso);
  const startOf = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(moment)) / DAY_MS);
  if (days <= 7) {
    return new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(-days, "day");
  }
  return new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }).format(moment);
}

/** When a sync opens again: "today at 18:00", "tomorrow at 14:20", or a date further out. */
export function formatNextSync(t: TFunction, language: string, iso: string, now = new Date()) {
  const moment = new Date(iso);
  const time = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" }).format(
    moment,
  );
  if (sameDay(moment, now)) return t("connections.laterToday", { time });
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (sameDay(moment, tomorrow)) return t("connections.tomorrowAt", { time });
  const date = new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }).format(moment);
  return t("connections.dateAt", { date, time });
}

/** The day a snapshot of hours belongs to is the person's day, so the server needs their zone. */
export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A service's own name, never translated. Kept whole at the end of a line, "Epic Games" too. */
export function serviceName(t: TFunction, provider: ConnectionProvider): string {
  return t(`connections.${provider}`).replaceAll(" ", "\u00a0");
}
