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

/** A day's date and weekday apart, for the diary's two-line dates: "November 13" and "Friday". */
export function formatDayParts(
  language: string,
  day: string,
  now = new Date(),
): { title: string; weekday: string } {
  const date = parse(day);
  const showYear = date.getUTCFullYear() !== now.getFullYear();
  const title = new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    ...(showYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  })
    .format(date)
    .replace(YEAR_MARK, "");
  const weekday = new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" }).format(
    date,
  );
  return { title, weekday: language === "ru" ? weekday : capitalize(weekday) };
}

/** "August 2026", in the nominative case Russian needs for a month on its own. */
export function formatMonth(language: string, month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  const name = new Intl.DateTimeFormat(language, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(Date.UTC(year, number - 1, 1)))
    .replace(YEAR_MARK, "");
  return capitalize(name);
}

/** The month's name alone, as under the strip's bars: "August". */
export function formatMonthName(language: string, month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  return capitalize(
    new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" }).format(
      new Date(Date.UTC(year, number - 1, 1)),
    ),
  );
}

/** "Mon".."Sun": a week from Monday in both languages. */
export function weekdayNames(language: string): string[] {
  // 5 January 2026 is a Monday.
  return Array.from({ length: 7 }, (_, index) =>
    capitalize(
      new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" })
        .format(new Date(Date.UTC(2026, 0, 5 + index)))
        .replace(/\.$/u, ""),
    ),
  );
}

/** "2 years 3 months", "5 months", "18 days": how long collecting a set took. */
export function formatPeriod(t: TFunction, from: string, to: string): string {
  const [fromYear = 0, fromMonth = 1, fromDay = 1] = from.split("-").map(Number);
  const [toYear = 0, toMonth = 1, toDay = 1] = to.split("-").map(Number);
  let months = (toYear - fromYear) * 12 + (toMonth - fromMonth);
  if (toDay < fromDay) months -= 1;
  if (months < 1) {
    const days = Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000) + 1;
    return t("diary.period.days", { count: days });
  }
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [
    ...(years > 0 ? [t("diary.period.years", { count: years })] : []),
    ...(rest > 0 ? [t("diary.period.months", { count: rest })] : []),
  ].join(" ");
}

export const shiftDay = (day: string, days: number) =>
  new Date(parse(day).getTime() + days * 86_400_000).toISOString().slice(0, 10);
