import {
  CalendarCell,
  CalendarHead,
  CalendarMessage,
  CalendarPanel,
  CalendarWeek,
  CalendarWeekdays,
  FormMessage,
  TextButton,
} from "@mainquest/ui";
import { groupDayByGame } from "@mainquest/domain";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { useCoverTint } from "../library/useCoverTint.js";
import { useDelayed } from "../shell/useDelayed.js";
import { DayTiles, fullOf } from "./DayView.js";
import type { Tips } from "./DayView.js";
import {
  formatDayParts,
  formatDiaryDay,
  formatDuration,
  formatMonth,
  shiftDay,
  todayInBrowser,
  weekdayNames,
} from "./format.js";
import { rangeOptions } from "./queries.js";
import type { FeedDay } from "./queries.js";
import type { Note } from "./NoteDialog.js";

const SKELETON_DELAY_MS = 200;
const WEEK = 7;
/** A cell shows this many covers; the rest of the day is in its panel. */
const CELL_COVERS = 3;

/** "2026-08" a month before or after. */
export function shiftMonth(month: string, by: number): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + by, 1));
  return date.toISOString().slice(0, 7);
}

/** The Monday on or before the first of the month to the Sunday on or after its last day. */
function gridOf(month: string): string[] {
  const first = `${month}-01`;
  const monday = (Date.parse(`${first}T00:00:00Z`) / 86_400_000 + 3) % WEEK;
  const start = shiftDay(first, -monday);
  const last = shiftDay(`${shiftMonth(month, 1)}-01`, -1);
  const days: string[] = [];
  for (let day = start; day <= last || days.length % WEEK !== 0; day = shiftDay(day, 1)) {
    days.push(day);
  }
  return days;
}

interface CalendarProps {
  month: string;
  /** The day whose panel is open. */
  open: string | null;
  onMonth: (month: string) => void;
  onOpen: (day: string | null) => void;
  tips: Tips;
  onEditNote: (note: Note, opener: HTMLElement) => void;
}

export function Calendar({ month, open, onMonth, onOpen, tips, onEditNote }: CalendarProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === "ru" ? "ru" : "en";
  const { api } = useApi();
  const grid = gridOf(month);
  const from = grid[0] ?? `${month}-01`;
  const to = grid.at(-1) ?? from;
  const range = useQuery(rangeOptions(api, from, to, language));
  const showSkeleton = useDelayed(range.isPending, SKELETON_DELAY_MS);
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const today = todayInBrowser();
  const current = today.slice(0, 7);

  // Only this month's grid: the month before may still be shown while this one loads.
  const days = range.isPlaceholderData ? [] : (range.data?.days ?? []);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const inMonth = (date: string) => date.startsWith(month);
  const total = [...byDate.values()]
    .filter((day) => inMonth(day.date))
    .reduce((sum, day) => sum + day.minutes, 0);
  const start = range.data?.start ?? null;

  const close = () => {
    const opener = open === null ? undefined : cells.current.get(open);
    onOpen(null);
    opener?.focus();
  };

  const weeks = Array.from({ length: grid.length / WEEK }, (_, index) =>
    grid.slice(index * WEEK, (index + 1) * WEEK),
  );
  const shown = range.data !== undefined || showSkeleton;

  return (
    <section
      aria-label={t("diary.viewCalendar")}
      onKeyDown={(event) => {
        // An open trophy tip takes the first Escape for itself.
        if (event.key === "Escape" && open !== null && tips.open === null) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <CalendarHead
        title={formatMonth(language, month)}
        total={total > 0 ? t("diary.monthPlayed", { time: formatDuration(t, total) }) : null}
        previous={{
          label: t("diary.previousMonth"),
          // Unknown while a month fails to load: the way back stays open then.
          disabled: start !== null && month <= start.slice(0, 7),
          onClick: () => {
            onMonth(shiftMonth(month, -1));
          },
        }}
        next={{
          label: t("diary.nextMonth"),
          disabled: month >= current,
          onClick: () => {
            onMonth(shiftMonth(month, 1));
          },
        }}
      />
      {range.isError ? (
        <CalendarMessage>
          <div role="alert">
            <FormMessage>{t("diary.monthFailed")}</FormMessage>
            <TextButton
              onClick={() => {
                void range.refetch();
              }}
            >
              {t("error.retry")}
            </TextButton>
          </div>
        </CalendarMessage>
      ) : null}
      <CalendarWeekdays names={weekdayNames(language)} />
      {shown || range.isError
        ? weeks.map((week) => {
            const openIndex = open === null ? -1 : week.indexOf(open);
            const openDay = openIndex === -1 || open === null ? undefined : byDate.get(open);
            return (
              <CalendarWeek
                key={week[0]}
                cells={week.map((date) => (
                  <Cell
                    key={date}
                    date={date}
                    day={byDate.get(date)}
                    outside={!inMonth(date)}
                    today={date === today}
                    expanded={date === open}
                    register={(node) => {
                      if (node) cells.current.set(date, node);
                      else cells.current.delete(date);
                    }}
                    onClick={() => {
                      onOpen(date === open ? null : date);
                    }}
                  />
                ))}
                panel={
                  openDay ? (
                    <CalendarPanel
                      label={formatDiaryDay(language, openDay.date)}
                      title={formatDiaryDay(language, openDay.date)}
                      total={
                        openDay.minutes > 0
                          ? `· ${t("diary.playedTotal", { time: formatDuration(t, openDay.minutes) })}`
                          : null
                      }
                      closeLabel={t("diary.close")}
                      onClose={close}
                      pointer={(openIndex + 0.5) / WEEK}
                    >
                      <DayTiles day={openDay} tips={tips} onEditNote={onEditNote} />
                    </CalendarPanel>
                  ) : null
                }
              />
            );
          })
        : null}
    </section>
  );
}

function Cell({
  date,
  day,
  outside,
  today,
  expanded,
  register,
  onClick,
}: {
  date: string;
  day: FeedDay | undefined;
  outside: boolean;
  today: boolean;
  expanded: boolean;
  register: (node: HTMLButtonElement | null) => void;
  onClick: () => void;
}) {
  const { t, i18n } = useTranslation();
  const full = day ? fullOf(day) : undefined;
  const tint = useCoverTint(full?.game.coverUrl ?? null);
  const number = Number(date.slice(8));
  if (outside || !day) {
    return <CalendarCell day={number} label="" outside={outside} today={today} covers={[]} />;
  }
  const groups = groupDayByGame(day.items);
  const games = groups.flatMap((group) => {
    const first = group.events[0];
    return first && "game" in first ? [first.game] : [];
  });
  const many = day.items.flatMap((item) => (item.kind === "many" ? item.games : []));
  const others = games.filter((game) => game.gameId !== full?.game.gameId);
  const completed = day.items.some(
    (item) =>
      (item.kind === "playthroughEnd" && item.result === "completed") ||
      (item.kind === "status" && item.status === "completed") ||
      (item.kind === "many" && item.status === "completed"),
  );
  const trophies = day.items.some(
    (item) => item.kind === "achievements" || item.kind === "platinum" || item.kind === "complete",
  );
  const mark = full
    ? full.kind === "platinum"
      ? t("diary.markPlatinum")
      : t("diary.markComplete")
    : undefined;
  const names = [...games, ...many].map((game) => game.name);
  const { title } = formatDayParts(i18n.language, date);

  return (
    <CalendarCell
      ref={register}
      day={number}
      label={[`${title}: ${names.join(", ")}`, ...(mark ? [mark.toLocaleLowerCase()] : [])].join(
        ", ",
      )}
      today={today}
      covers={(full ? others.slice(0, CELL_COVERS - 1) : games.slice(0, CELL_COVERS)).map(
        (game) => game.coverUrl,
      )}
      // A day of a whole set gives its room to the game's name instead.
      hours={day.minutes > 0 && !full ? formatDuration(t, day.minutes) : undefined}
      completed={completed}
      trophies={trophies}
      full={
        full && mark
          ? {
              mark,
              cover: full.game.coverUrl,
              medal: full.kind === "platinum" ? full.item.iconUrl : full.last.iconUrl,
              name: games.length === 1 ? full.game.name : undefined,
              tint,
            }
          : undefined
      }
      expanded={expanded}
      onClick={onClick}
    />
  );
}
