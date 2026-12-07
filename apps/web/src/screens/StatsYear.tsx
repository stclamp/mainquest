import type { StatsYearBlock } from "@mainquest/contracts";
import { platformFamily } from "@mainquest/domain";
import {
  BlockFailed,
  EarnedLine,
  EndStrip,
  EndStripItem,
  Hero,
  Highlights,
  MeterRow,
  MeterRows,
  MonthBar,
  MonthBars,
  MonthColumn,
  MonthColumns,
  NarrowOnly,
  PlatformIcon,
  RankList,
  RankRow,
  SectionHead,
  ShareBar,
  ShareKey,
  ShareKeys,
  ShowAllButton,
  StatsColumn,
  StatsColumns,
  StatsNote,
  StatsPage,
  StatsSection,
  YearEmpty,
  YearFrameSkeleton,
  YearHead,
  YearSection,
  YearSkeleton,
} from "@mainquest/ui";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { formatShortDay } from "../diary/format.js";
import { useCoverColors } from "../diary/useCoverColors.js";
import {
  EndCoverRouterLink,
  HighlightRouterLink,
  MonthMoreRouterLink,
  RankNameRouterLink,
  TextRouterLink,
  YearAsideRouterLink,
} from "../shell/links.js";
import { formatHours, servicesOf, sourceLine } from "../stats/format.js";
import { yearOptions } from "../stats/queries.js";
import type { YearStats } from "../stats/queries.js";
import { Page } from "./Page.js";
import { PeriodTabs } from "./Stats.js";
import { useTitle } from "./useTitle.js";

/** Games of the year by hours before the rest are asked for. */
const TOP_SHOWN = 6;
/** Ends shown under a month before "more". */
const MONTH_ENDS = 3;
/** The darkest shade is for the genres left over, so the named ones skip it. */
const GENRE_SHADES = [0, 1, 2, 3, 5];
const REST_SHADE = 4;

type Run = NonNullable<YearStats["months"]>[number]["runs"][number];
type Highlight = NonNullable<YearStats["achievements"]>["highlights"][number];
/** What stands under a month: a playthrough that ended, or a set made whole. */
type End = { kind: "run"; run: Run } | { kind: "highlight"; highlight: Highlight };

const parseDay = (day: string) => new Date(`${day}T00:00:00Z`);

/** A month's short name in three letters and without a dot, as the ribbon and the dates write it. */
const threeLetters = (month: string) => month.replace(/\.$/u, "").slice(0, 3);

/** "Apr 12", the day with a short month: the year is in the heading. */
function dayMonth(language: string, day: string): string {
  return new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" })
    .formatToParts(parseDay(day))
    .map(({ type, value }) => (type === "month" ? threeLetters(value) : value))
    .join("");
}

/** "April 12", the day with the month in full, for those who listen. */
function dayMonthLong(language: string, day: string): string {
  return new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(parseDay(day));
}

function monthNames(language: string, month: number) {
  const date = new Date(Date.UTC(2026, month, 1));
  const name = (style: "short" | "long") =>
    new Intl.DateTimeFormat(language, { month: style, timeZone: "UTC" }).format(date);
  const short = threeLetters(name("short"));
  return { short, letter: short.charAt(0), name: name("long") };
}

/** What the year came to, in one line: nothing that is zero is said. */
function yearLine(t: TFunction, language: string, data: YearStats): string | null {
  const totals = data.totals;
  if (!totals) return null;
  const number = new Intl.NumberFormat(language);
  const value = (count: number) => ({ count, value: number.format(count) });
  const parts: string[] = [];
  if (totals.minutes > 0) {
    const hours =
      totals.minutes < 60
        ? t("stats.lineMinutes", value(totals.minutes))
        : t("stats.lineHours", value(Math.round(totals.minutes / 60)));
    parts.push(t("stats.lineInGames", { ...value(totals.games), hours }));
    if (totals.completed > 0) parts.push(t("stats.lineToEnd", value(totals.completed)));
  } else if (totals.completed > 0) {
    parts.push(t("stats.lineCompleted", value(totals.completed)));
    if (totals.platinums > 0) parts.push(t("stats.linePlatinums", value(totals.platinums)));
  } else {
    if (totals.platinums > 0) parts.push(t("stats.linePlatinums", value(totals.platinums)));
    const trophies = data.achievements?.trophies ?? totals.earned;
    const steam = data.achievements?.steam ?? 0;
    const earned = [
      ...(trophies > 0 ? [t("stats.lineTrophies", value(trophies))] : []),
      ...(steam > 0 ? [t("stats.lineAchievements", value(steam))] : []),
    ];
    const [first, second] = earned;
    if (first !== undefined) {
      parts.push(second === undefined ? first : t("stats.and", { first, second }));
    }
  }
  return parts.length > 0 ? parts.join(", ") : null;
}

/** Where the hours of the year come from, under its months. */
function yearSourceLine(t: TFunction, language: string, data: YearStats): string {
  const since = data.hoursSince;
  const before =
    since.day !== null && since.providers.length > 0 && data.year < Number(since.day.slice(0, 4));
  if (!before || since.day === null) return sourceLine(t, language, since);
  // Hours noted in the diary that year are hours all the same.
  if (since.notedBefore) return t("stats.fromNotes");
  return t("stats.noHoursYear", {
    count: since.providers.length,
    year: data.year,
    services: servicesOf(t, since.providers),
    date: formatShortDay(language, since.day),
  });
}

/** Whether the year has nothing to show at all. */
function isEmpty(data: YearStats): boolean {
  if (data.failed.length > 0) return false;
  const { totals, achievements } = data;
  return (
    totals !== null &&
    totals.minutes === 0 &&
    totals.completed === 0 &&
    totals.earned === 0 &&
    (achievements?.highlights.length ?? 0) === 0 &&
    (data.months ?? []).every(({ runs }) => runs.length === 0)
  );
}

export function StatsYear({ year }: { year: number }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === "ru" ? "ru" : "en";
  const { api } = useApi();
  const query = useQuery(yearOptions(api, year, language));
  const title = t("stats.yearTitle", { year });

  if (query.isPending) {
    return (
      <Page title={title} hideTitle>
        <Hero src={null} size="year" fill={<YearFrameSkeleton />}>
          {null}
        </Hero>
        <YearSkeleton />
      </Page>
    );
  }
  if (query.isError) {
    return (
      <Page title={title}>
        <BlockFailed
          message={t("stats.loadFailed")}
          retry={t("error.retry")}
          onRetry={() => void query.refetch()}
        />
      </Page>
    );
  }

  const data = query.data;
  const tabs = <PeriodTabs years={data.years ?? []} current={year} />;

  if (isEmpty(data)) {
    // The menu opens the current year; early in January, or in a new collection, there is nothing
    // in it yet, so all time stands in rather than an empty page. Replacing keeps Back off it.
    if (year === new Date().getFullYear()) return <Navigate to="/stats" replace />;
    return (
      <Page title={title}>
        <StatsPage>
          {tabs}
          <YearEmpty>
            <p>{t("stats.yearEmpty", { year })}</p>
            <TextRouterLink to="/stats">{t("stats.allTime")}</TextRouterLink>
          </YearEmpty>
        </StatsPage>
      </Page>
    );
  }

  const body = <YearBody data={data} tabs={tabs} retry={() => void query.refetch()} />;
  return data.hero ? (
    <Framed data={data} title={title} body={body} />
  ) : (
    <Page title={title}>{body}</Page>
  );
}

function Framed({ data, title, body }: { data: YearStats; title: string; body: ReactNode }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  useTitle(title);
  const hero = data.hero;
  if (!hero) return null;
  const [top] = data.topGames ?? [];

  return (
    <>
      <Hero src={hero.backgroundUrl} size="year">
        <YearHead
          caption={t("stats.yearCaption")}
          year={String(data.year)}
          line={yearLine(t, language, data)}
          aside={
            top ? (
              <YearAsideRouterLink
                to="/games/$gameId"
                params={{ gameId: top.game.gameId }}
                search={{}}
                cover={top.game.coverUrl}
                caption={t("stats.mostTime")}
                title={`${top.game.name} · ${formatHours(t, language, top.minutes)}`}
              />
            ) : null
          }
        />
      </Hero>
      {body}
    </>
  );
}

function YearBody({ data, tabs, retry }: { data: YearStats; tabs: ReactNode; retry: () => void }) {
  const { t } = useTranslation();
  const failedBlock = (block: Exclude<StatsYearBlock, "hero" | "years">) => (
    <BlockFailed message={t(`stats.failed.${block}`)} retry={t("error.retry")} onRetry={retry} />
  );

  return (
    <StatsPage>
      {tabs}
      {data.totals === null ? failedBlock("totals") : null}
      <Months data={data} failed={failedBlock("months")} />
      <Lists data={data} failedBlock={failedBlock} />
      <Genres data={data} failed={failedBlock("genres")} />
    </StatsPage>
  );
}

function EndLink({ end, language }: { end: End; language: string }) {
  const { t } = useTranslation();
  if (end.kind === "run") {
    const { game, date, result } = end.run;
    const day = dayMonth(language, date);
    const long = dayMonthLong(language, date);
    return (
      <EndCoverRouterLink
        to="/games/$gameId"
        params={{ gameId: game.gameId }}
        search={{}}
        cover={game.coverUrl}
        faint={result === "dropped"}
        caption={result === "dropped" ? t("stats.droppedMark", { date: day }) : day}
        aria-label={t(result === "dropped" ? "stats.runDropped" : "stats.runCompleted", {
          name: game.name,
          date: long,
        })}
      />
    );
  }
  const { game, date, kind } = end.highlight;
  const day = dayMonth(language, date);
  return (
    <EndCoverRouterLink
      to="/games/$gameId"
      params={{ gameId: game.gameId }}
      search={{}}
      cover={game.coverUrl}
      caption={t(kind === "platinum" ? "stats.platinumMark" : "stats.completeMark", { date: day })}
      aria-label={t(
        kind === "platinum" ? "stats.highlightLabelPlatinum" : "stats.highlightLabelComplete",
        { name: game.name, date: dayMonthLong(language, date) },
      )}
    />
  );
}

function Months({ data, failed }: { data: YearStats; failed: ReactNode }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const months = data.months;
  const colors = useCoverColors(
    (months ?? []).flatMap(({ game }) => (game?.coverUrl ? [game.coverUrl] : [])),
  );

  if (months === null) {
    return (
      <YearSection labelledBy="year-months">
        <SectionHead id="year-months" title={t("stats.months")} hint="" />
        {failed}
      </YearSection>
    );
  }

  const hasHours = months.some(({ minutes }) => minutes > 0);
  const hasRuns = months.some(({ runs }) => runs.length > 0);
  // A year with neither shows its platinums and full sets under the months instead.
  const highlights = !hasHours && !hasRuns ? (data.achievements?.highlights ?? []) : [];
  const ends: End[][] = months.map(({ runs }) => runs.map((run): End => ({ kind: "run", run })));
  for (const highlight of highlights) {
    ends[Number(highlight.date.slice(5, 7)) - 1]?.push({ kind: "highlight", highlight });
  }
  if (!hasHours && ends.every((list) => list.length === 0)) return null;

  const longest = Math.max(...months.map(({ minutes }) => minutes), 1);
  const now = new Date();
  const currentMonth = now.getFullYear() === data.year ? now.getMonth() : -1;
  const number = new Intl.NumberFormat(language);
  const label = t("stats.monthsLabel", {
    year: data.year,
    list: months
      .map(
        ({ minutes }, index) =>
          `${monthNames(language, index).name} ${number.format(Math.round(minutes / 60))}`,
      )
      .join(", "),
  });
  const monthKey = (index: number) => `${String(data.year)}-${String(index + 1).padStart(2, "0")}`;
  const allEnds = ends.flat();

  return (
    <>
      <YearSection labelledBy="year-months">
        <SectionHead
          id="year-months"
          title={t("stats.months")}
          hint={
            hasHours
              ? t("stats.monthsHint")
              : highlights.length > 0
                ? t("stats.monthsHintTrophies")
                : t("stats.monthsHintNoHours")
          }
        />
        {hasHours ? (
          <MonthBars label={label}>
            {months.map(({ minutes, game }, index) => (
              <MonthBar
                key={index}
                bar={
                  minutes > 0
                    ? {
                        value: formatHours(t, language, minutes),
                        // Under an hour, rounding would say "0" on a played month.
                        shortValue: minutes < 60 ? "<1" : number.format(Math.round(minutes / 60)),
                        fraction: minutes / longest,
                        color: game?.coverUrl ? colors.get(game.coverUrl) : undefined,
                        top: minutes === longest,
                        current: index === currentMonth,
                      }
                    : null
                }
              />
            ))}
          </MonthBars>
        ) : null}
        <MonthColumns>
          {ends.map((list, index) => {
            const names = monthNames(language, index);
            const more = list.length - MONTH_ENDS;
            return (
              <MonthColumn key={index} short={names.short} letter={names.letter} name={names.name}>
                {list.slice(0, MONTH_ENDS).map((end) => (
                  <EndLink
                    key={
                      end.kind === "run"
                        ? `run:${end.run.game.gameId}:${end.run.date}`
                        : `set:${end.highlight.game.gameId}:${end.highlight.date}:${end.highlight.kind}`
                    }
                    end={end}
                    language={language}
                  />
                ))}
                {more > 0 ? (
                  <MonthMoreRouterLink
                    to="/diary"
                    search={{ view: "calendar", month: monthKey(index), day: undefined }}
                  >
                    {t("stats.more", { count: more })}
                  </MonthMoreRouterLink>
                ) : null}
              </MonthColumn>
            );
          })}
        </MonthColumns>
        <StatsNote>{yearSourceLine(t, language, data)}</StatsNote>
      </YearSection>
      {allEnds.length > 0 ? (
        <NarrowOnly>
          <YearSection labelledBy="year-ends">
            <SectionHead
              id="year-ends"
              title={hasRuns ? t("stats.finished") : t("stats.highlightsTitle")}
              hint=""
            />
            <EndStrip>
              {allEnds.map((end) => (
                <EndStripItem
                  key={
                    end.kind === "run"
                      ? `run:${end.run.game.gameId}:${end.run.date}`
                      : `set:${end.highlight.game.gameId}:${end.highlight.date}:${end.highlight.kind}`
                  }
                >
                  <EndLink end={end} language={language} />
                </EndStripItem>
              ))}
            </EndStrip>
          </YearSection>
        </NarrowOnly>
      ) : null}
    </>
  );
}

function Lists({
  data,
  failedBlock,
}: {
  data: YearStats;
  failedBlock: (block: "topGames" | "platforms" | "achievements") => ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const number = new Intl.NumberFormat(language);
  const [expanded, setExpanded] = useState(false);
  const { topGames, platforms, achievements } = data;
  const noAchievements =
    achievements !== null &&
    achievements.highlights.length === 0 &&
    achievements.trophies === 0 &&
    achievements.steam === 0;
  if (topGames?.length === 0 && platforms?.length === 0 && noAchievements) return null;

  const largest = (list: { minutes: number }[]) =>
    Math.max(...list.map(({ minutes }) => minutes), 1);
  const share = (value: number) => t("stats.share", { value: number.format(value) });
  const row = (list: NonNullable<typeof topGames>, index: number, narrowHidden: boolean) => {
    const item = list[index];
    if (!item) return null;
    const { game, minutes } = item;
    return (
      <RankRow
        key={game.gameId}
        rank={index + 1}
        cover={game.coverUrl}
        name={
          <RankNameRouterLink
            to="/games/$gameId"
            params={{ gameId: game.gameId }}
            search={{}}
            title={game.name}
          >
            {game.name}
          </RankNameRouterLink>
        }
        value={formatHours(t, language, minutes)}
        fraction={minutes / largest(list)}
        wideOnly={narrowHidden}
      />
    );
  };

  const top =
    topGames === null ? (
      <StatsSection id="year-top" title={t("stats.topGames")}>
        {failedBlock("topGames")}
      </StatsSection>
    ) : topGames.length === 0 ? null : (
      <StatsSection id="year-top" title={t("stats.topGames")}>
        <RankList>
          {topGames
            .slice(0, TOP_SHOWN)
            // A phone shows one fewer, until the rest are asked for.
            .map((_, index) =>
              row(
                topGames,
                index,
                !expanded && topGames.length > TOP_SHOWN && index === TOP_SHOWN - 1,
              ),
            )}
        </RankList>
        {topGames.length > TOP_SHOWN ? (
          <>
            <ShowAllButton
              expanded={expanded}
              aria-controls="year-top-rest"
              onClick={() => {
                setExpanded((value) => !value);
              }}
            >
              {expanded
                ? t("stats.showFewer")
                : t("stats.showAll", { count: number.format(topGames.length) })}
            </ShowAllButton>
            <div id="year-top-rest">
              {expanded ? (
                <RankList start={TOP_SHOWN + 1}>
                  {topGames
                    .slice(TOP_SHOWN)
                    .map((_, index) => row(topGames, TOP_SHOWN + index, false))}
                </RankList>
              ) : null}
            </div>
          </>
        ) : null}
      </StatsSection>
    );

  const platformBlock =
    platforms?.length === 0 ? null : (
      <StatsSection id="year-platforms" title={t("stats.platforms")}>
        {platforms === null ? (
          failedBlock("platforms")
        ) : (
          <MeterRows>
            {platforms.map(({ platform, name, minutes, share: part }) => {
              const label =
                platform === null
                  ? t("stats.noPlatform")
                  : t(`stats.platformNames.${platform}`, { defaultValue: name ?? platform });
              const family = platform === null ? undefined : platformFamily(platform);
              return (
                <MeterRow
                  key={platform ?? ""}
                  icon={
                    family ? (
                      <span aria-hidden="true">
                        <PlatformIcon mark={family} label={label} />
                      </span>
                    ) : null
                  }
                  label={label}
                  value={formatHours(t, language, minutes)}
                  share={share(part)}
                  fraction={minutes / largest(platforms)}
                />
              );
            })}
          </MeterRows>
        )}
      </StatsSection>
    );

  const achievementBlock = noAchievements ? null : (
    <StatsSection id="year-achievements" title={t("stats.achievements")}>
      {achievements === null ? (
        failedBlock("achievements")
      ) : (
        <>
          {achievements.highlights.length > 0 ? (
            <Highlights>
              {achievements.highlights.map(({ game, kind, date }) => (
                <HighlightRouterLink
                  key={`${game.gameId}:${kind}:${date}`}
                  to="/games/$gameId"
                  params={{ gameId: game.gameId }}
                  search={{}}
                  cover={game.coverUrl}
                  name={game.name}
                  caption={t(
                    kind === "platinum" ? "stats.highlightPlatinum" : "stats.highlightComplete",
                    { date: dayMonthLong(language, date) },
                  )}
                />
              ))}
            </Highlights>
          ) : null}
          <EarnedCounts trophies={achievements.trophies} steam={achievements.steam} />
        </>
      )}
    </StatsSection>
  );

  return (
    // Without games by hours the other column moves to the left rather than leave it empty.
    <StatsColumns>
      {top}
      <StatsColumn>
        {platformBlock}
        {achievementBlock}
      </StatsColumn>
    </StatsColumns>
  );
}

function EarnedCounts({ trophies, steam }: { trophies: number; steam: number }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const parts = [
    ...(trophies > 0
      ? [t("stats.earnedTrophies", { count: trophies, value: number.format(trophies) })]
      : []),
    ...(steam > 0 ? [t("stats.earnedSteam", { count: steam, value: number.format(steam) })] : []),
  ];
  const [first, second] = parts;
  if (first === undefined) return null;
  return (
    <EarnedLine>
      {t("stats.earnedYear", {
        list: second === undefined ? first : t("stats.and", { first, second }),
      })}
    </EarnedLine>
  );
}

function Genres({ data, failed }: { data: YearStats; failed: ReactNode }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { genres } = data;
  if (genres?.length === 0) return null;
  const name = (genre: string | null) =>
    genre === null ? t("stats.otherGenres") : t(`genres.${genre}`, { defaultValue: genre });
  const shade = (genre: string | null, index: number) =>
    genre === null ? REST_SHADE : (GENRE_SHADES[index] ?? REST_SHADE);
  const share = (value: number) =>
    t("stats.share", { value: new Intl.NumberFormat(language).format(value) });

  return (
    <StatsSection id="year-genres" title={t("stats.genres")} ruled>
      {genres === null ? (
        failed
      ) : (
        <>
          <ShareBar
            label={t("stats.genresLabel", {
              list: genres
                .map(({ genre, share: part }) => `${name(genre)} ${share(part)}`)
                .join(", "),
            })}
            parts={genres.map(({ minutes }) => minutes)}
            shades={genres.map(({ genre }, index) => shade(genre, index))}
          />
          <ShareKeys>
            {genres.map(({ genre, minutes, share: part }, index) => (
              <ShareKey
                key={genre ?? ""}
                shade={shade(genre, index)}
                label={name(genre)}
                value={`${formatHours(t, language, minutes)} · ${share(part)}`}
              />
            ))}
          </ShareKeys>
        </>
      )}
    </StatsSection>
  );
}
