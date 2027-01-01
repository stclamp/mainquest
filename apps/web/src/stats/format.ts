import type { StatsOverview } from "@mainquest/contracts";
import type { TFunction } from "i18next";
import { formatShortDay } from "../diary/format.js";

type HoursSince = StatsOverview["hoursSince"];

const SERVICE_NAMES = {
  steam: "Steam",
  psn: "PlayStation",
  xbox: "Xbox",
  epic: "Epic Games",
} as const;

/** Hours as the screen writes them: whole hours, or minutes under one. */
export function formatHours(t: TFunction, language: string, minutes: number): string {
  if (minutes < 60) return t("hours.minutes", { count: minutes });
  const hours = Math.round(minutes / 60);
  return t("stats.hoursShort", { value: new Intl.NumberFormat(language).format(hours) });
}

export function servicesOf(t: TFunction, providers: ("steam" | "psn" | "xbox" | "epic")[]): string {
  // Steam first, whatever order the services were connected in.
  const names = (["steam", "psn", "xbox", "epic"] as const)
    .filter((provider) => providers.includes(provider))
    .map((provider) => SERVICE_NAMES[provider]);
  const last = names.at(-1);
  if (last === undefined) return "";
  return names.length === 1
    ? last
    : t("stats.and", { first: names.slice(0, -1).join(", "), second: last });
}

/** Where the hours of years come from, under the table. */
export function sourceLine(t: TFunction, language: string, since: HoursSince): string {
  if (since.day === null || since.providers.length === 0) return t("stats.fromNotes");
  const line = t("stats.since", {
    count: since.providers.length,
    services: servicesOf(t, since.providers),
    date: formatShortDay(language, since.day),
  });
  return since.notedBefore ? `${line}${t("stats.sinceBefore")}` : line;
}
