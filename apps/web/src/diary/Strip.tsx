import { DiaryStrip, DiaryStripSkeleton } from "@mainquest/ui";
import type { StripBar } from "@mainquest/ui";
import { STRIP_DAYS } from "@mainquest/contracts";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { useDelayed } from "../shell/useDelayed.js";
import { formatDayParts, formatDuration, formatMonthName, formatShortDay } from "./format.js";
import { stripOptions } from "./queries.js";
import { useCoverColors } from "./useCoverColors.js";

const SKELETON_DELAY_MS = 200;
/** Four hours fill a bar to the top; a longer day stays at the top. */
const FULL_MINUTES = 240;
/** Fewer bars than this leave no room for a month's name. */
const MONTH_NAME_DAYS = 4;

interface StripProps {
  /** A game's own strip, on its page. */
  gameId?: string | undefined;
  picked: string | null;
  onPick: (date: string) => void;
}

/** Ten weeks above the feed, a bar a day: how long, and in what. */
export function Strip({ gameId, picked, onPick }: StripProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { api } = useApi();
  const strip = useQuery(stripOptions(api, gameId));
  const showSkeleton = useDelayed(strip.isPending, SKELETON_DELAY_MS);
  const colors = useCoverColors(
    (strip.data?.days ?? []).flatMap((day) => (day.game?.coverUrl ? [day.game.coverUrl] : [])),
  );

  if (strip.isPending) return showSkeleton ? <DiaryStripSkeleton days={STRIP_DAYS} /> : null;
  // The strip is a way in, not the diary itself: without it the feed still works.
  if (strip.data === undefined) return null;
  const { days, hoursSince } = strip.data;
  if (!days.some((day) => day.events)) return null;

  const bars: StripBar[] = days.map((day) => {
    const date = formatDayParts(language, day.date).title;
    return {
      date: day.date,
      label:
        day.minutes > 0
          ? t("diary.barPlayed", { date, time: formatDuration(t, day.minutes) })
          : t("diary.barEvents", { date }),
      shape: day.minutes > 0 ? "bar" : day.events ? "dot" : "none",
      height: day.minutes / FULL_MINUTES,
      color: day.game?.coverUrl ? colors.get(day.game.coverUrl) : undefined,
      picked: day.date === picked,
    };
  });

  const months: { name: string; start: number; span: number }[] = [];
  days.forEach((day, index) => {
    const month = day.date.slice(0, 7);
    const last = months.at(-1);
    if (last && days[last.start]?.date.slice(0, 7) === month) last.span += 1;
    else months.push({ name: month, start: index, span: 1 });
  });

  // The line explains bars of hours, which only connections give by day.
  const hint =
    hoursSince === null
      ? null
      : t(gameId === undefined ? "diary.stripHint" : "diary.stripGameHint", {
          date: formatShortDay(language, hoursSince),
        });

  return (
    <DiaryStrip
      label={gameId === undefined ? t("diary.stripLabel") : t("diary.stripGameLabel")}
      bars={bars}
      months={months.map((month) => ({
        ...month,
        name: month.span < MONTH_NAME_DAYS ? "" : formatMonthName(language, month.name),
      }))}
      hint={hint}
      onPick={onPick}
    />
  );
}
