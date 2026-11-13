import type { TFunction } from "i18next";

/** The "year" abbreviation Russian dates end with, which a heading does without. */
const YEAR_MARK = /\s?\u0433\.$/u;

const parse = (day: string) => {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date));
};

/** "13 November, Friday" in Russian order, "Friday, November 13" in English; a past year shows. */
export function formatDiaryDay(language: string, day: string, now = new Date()): string {
  const date = parse(day);
  const showYear = date.getUTCFullYear() !== now.getFullYear();
  if (language === "ru") {
    const dayMonth = new Intl.DateTimeFormat("ru", {
      day: "numeric",
      month: "long",
      ...(showYear ? { year: "numeric" } : {}),
      timeZone: "UTC",
    })
      .format(date)
      .replace(YEAR_MARK, "");
    const weekday = new Intl.DateTimeFormat("ru", { weekday: "long", timeZone: "UTC" }).format(
      date,
    );
    return `${dayMonth}, ${weekday}`;
  }
  return new Intl.DateTimeFormat(language, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(showYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(date);
}

/** "2 h 10 min", "40 min". */
export function formatDuration(t: TFunction, minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [
    ...(hours > 0 ? [t("hours.hours", { count: hours })] : []),
    ...(rest > 0 || hours === 0 ? [t("hours.minutes", { count: rest })] : []),
  ].join(" ");
}

const ORDINAL_WORDS = 10;

/** "second", "11th": a word up to ten, then a number. */
export function ordinal(t: TFunction, n: number): string {
  if (n >= 1 && n <= ORDINAL_WORDS) return t(`diary.ordinal.${String(n) as "1"}`);
  return t("diary.nth", { count: n, ordinal: true });
}

export const capitalize = (text: string) =>
  text.length === 0 ? text : text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** A calendar day in the language's short form, for a playthrough's dates. */
export function formatShortDay(language: string, day: string): string {
  return new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(parse(day))
    .replace(YEAR_MARK, "");
}

/** Today in the browser's own calendar, as the date field writes it. */
export function todayInBrowser(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
