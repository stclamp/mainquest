import { STATS_YEAR_COVERS } from "@mainquest/contracts";
import type { LibraryStatus, StatsBlock } from "@mainquest/contracts";
import { platformFamily } from "@mainquest/domain";
import {
  BlockFailed,
  CoverRun,
  MeterRow,
  MeterRows,
  MutedText,
  NarrowOnly,
  PlatformIcon,
  RankList,
  RankRow,
  ShareBar,
  ShareLegend,
  StatsColumn,
  StatsColumns,
  StatsEmpty,
  StatsFigure,
  StatsNote,
  StatsPage,
  StatsPhrase,
  StatsSection,
  StatsSkeleton,
  Tabs,
  WideOnly,
  YearCards,
  YearsRow,
  YearsTable,
} from "@mainquest/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { ImportProgress } from "../connections/HomeImport.js";
import { connectionsOptions, importingConnections } from "../connections/queries.js";
import {
  MainRouterLink,
  RankNameRouterLink,
  ShareLegendRouterLink,
  TabRouterLink,
  TextRouterLink,
  YearCardRouterLink,
  YearRouterLink,
} from "../shell/links.js";
import { formatHours, servicesOf, sourceLine } from "../stats/format.js";
import { overviewOptions } from "../stats/queries.js";
import type { Overview } from "../stats/queries.js";
import { Page } from "./Page.js";

/** Covers in a row of years on a phone, where eight do not fit. */
const NARROW_COVERS = 5;
/** The width of the faded edge of the tabs on a phone, which a tab must clear to be read. */
const TAB_FADE = 24;
/** Games by hours on a phone. */
const NARROW_TOP = 6;

type Years = NonNullable<Overview["years"]>;

export function Stats() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === "ru" ? "ru" : "en";
  const { api } = useApi();
  const overview = useQuery(overviewOptions(api, language));
  const connections = useQuery(connectionsOptions(api));
  const title = t("nav.stats");
  const isEmpty = overview.data?.totals?.games === 0 && overview.data.failed.length === 0;
  const isImporting = importingConnections(connections.data).length > 0;
  // Stays on until the numbers after the import are in, or the page would offer to connect again.
  const [isFollowing, setIsFollowing] = useState(false);

  // An empty page looks for the first games on every check; numbers already shown change only once,
  // when the import ends, or they would jump under the reader.
  useEffect(() => {
    if (connections.dataUpdatedAt === 0) return;
    if (isImporting) {
      setIsFollowing(true);
      if (isEmpty) void overview.refetch();
    } else if (isFollowing) {
      void overview.refetch().finally(() => {
        setIsFollowing(false);
      });
    }
  }, [connections.dataUpdatedAt]);

  // Without the connections an empty page can't tell whether to offer one. Asked once is enough:
  // after a failure the import line asks again, and waiting for it here would take the line away.
  if (overview.isPending || (isEmpty && !connections.isFetched)) {
    return (
      <Page title={title}>
        <StatsSkeleton />
      </Page>
    );
  }
  // A failed check during an import leaves what is already on the page.
  if (!overview.data) {
    return (
      <Page title={title}>
        <BlockFailed
          message={t("stats.loadFailed")}
          retry={t("error.retry")}
          onRetry={() => void overview.refetch()}
        />
      </Page>
    );
  }

  const data = overview.data;
  if (isEmpty) {
    return (
      <Page title={title}>
        <ImportProgress />
        <StatsEmpty>
          <MutedText>{t("stats.empty")}</MutedText>
          {isImporting || isFollowing ? null : (
            <>
              <MainRouterLink to="/connections">{t("stats.connect")}</MainRouterLink>
              <MutedText>
                {t("stats.emptyOr")}{" "}
                <TextRouterLink to="/search" state={{ focusSearch: true }}>
                  {t("stats.findFirst")}
                </TextRouterLink>
                .
              </MutedText>
            </>
          )}
        </StatsEmpty>
      </Page>
    );
  }

  const retry = () => void overview.refetch();
  const failedBlock = (block: StatsBlock) => (
    <BlockFailed message={t(`stats.failed.${block}`)} retry={t("error.retry")} onRetry={retry} />
  );

  return (
    <Page title={title}>
      <StatsPage>
        {data.years && data.years.length > 0 ? (
          <PeriodTabs years={data.years.map(({ year }) => year)} current={null} />
        ) : null}
        {data.totals ? <Totals data={data} /> : failedBlock("totals")}
        <Collection collection={data.collection} failed={failedBlock("collection")} />
        <YearsBlock data={data} failed={failedBlock("years")} />
        <Lists data={data} failedBlock={failedBlock} />
      </StatsPage>
    </Page>
  );
}

/** "All time" and every year with anything in it; empty current means "All time". */
export function PeriodTabs({ years, current }: { years: number[]; current: number | null }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);

  // On a phone the tabs scroll sideways: the current one is in view when the page opens.
  useEffect(() => {
    const nav = ref.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tab) return;
    // Past the right edge by this much, with room for the faded edge.
    const overflow = tab.getBoundingClientRect().right - nav.getBoundingClientRect().right;
    if (overflow > 0) nav.scrollLeft += overflow + TAB_FADE;
  }, [current]);

  return (
    <Tabs ref={ref} aria-label={t("stats.periods")}>
      <TabRouterLink to="/stats" current={current === null}>
        {t("stats.allTime")}
      </TabRouterLink>
      {years.map((year) => (
        <TabRouterLink
          key={year}
          to="/stats/$year"
          params={{ year: String(year) }}
          current={year === current}
        >
          {year}
        </TabRouterLink>
      ))}
    </Tabs>
  );
}

function Totals({ data }: { data: Overview }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const totals = data.totals;
  if (!totals) return null;
  const hours = Math.round(totals.minutes / 60);
  const { providers } = data.hoursSince;

  return (
    <>
      <StatsPhrase>
        {totals.minutes > 0 ? (
          <>
            {/* Under an hour, rounding would say "0 hours". */}
            {totals.minutes < 60 ? (
              <>
                <StatsFigure>{number.format(totals.minutes)}</StatsFigure>
                {t("stats.minutesIn", { count: totals.minutes })}
              </>
            ) : (
              <>
                <StatsFigure>{number.format(hours)}</StatsFigure>
                {t("stats.hoursIn", { count: hours })}
              </>
            )}
            <StatsFigure>{number.format(totals.games)}</StatsFigure>
            {t("stats.gamesCompleted", { count: totals.games })}
          </>
        ) : (
          <>
            <StatsFigure>{number.format(totals.games)}</StatsFigure>
            {t("stats.gamesOnly", { count: totals.games })}
          </>
        )}
        <StatsFigure>{number.format(totals.completed)}</StatsFigure>
        {t("stats.completedEnd")}
      </StatsPhrase>
      {totals.minutes > 0 ? (
        <StatsNote>
          {providers.length > 0
            ? t("stats.hoursNote", { count: providers.length, services: servicesOf(t, providers) })
            : t("stats.hoursNoteNoImport")}
        </StatsNote>
      ) : null}
    </>
  );
}

function Collection({
  collection,
  failed,
}: {
  collection: Overview["collection"];
  failed: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  if (collection?.length === 0) return null;
  const name = (status: LibraryStatus) => t(`library.status.${status}`);

  return (
    <StatsSection id="stats-collection" title={t("stats.collection")}>
      {collection === null ? (
        failed
      ) : (
        <>
          <ShareBar
            label={t("stats.collectionLabel", {
              list: collection
                .map(({ status, count }) => `${name(status)} ${number.format(count)}`)
                .join(", "),
            })}
            parts={collection.map(({ count }) => count)}
          />
          <ShareLegend>
            {collection.map(({ status, count }, index) => (
              <ShareLegendRouterLink
                key={status}
                to="/"
                search={{ status, sort: undefined }}
                shade={index}
                count={number.format(count)}
              >
                {name(status)}
              </ShareLegendRouterLink>
            ))}
          </ShareLegend>
        </>
      )}
    </StatsSection>
  );
}

function YearsBlock({ data, failed }: { data: Overview; failed: ReactNode }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const number = new Intl.NumberFormat(language);
  const { years } = data;
  if (years?.length === 0) return null;

  const content = (list: Years) => {
    const longest = Math.max(...list.map(({ minutes }) => minutes ?? 0), 1);
    const covers = (row: Years[number], shown: number) => {
      const games = row.games.slice(0, shown);
      const more = row.completed - games.length;
      return {
        covers: games.map(({ gameId, name, coverUrl }) => ({ key: gameId, src: coverUrl, name })),
        more: more > 0 ? t("stats.more", { count: more }) : null,
      };
    };
    return (
      <>
        <WideOnly>
          <YearsTable
            labels={{
              year: t("stats.year"),
              hours: t("stats.hours"),
              completed: t("stats.completed"),
              platinums: t("stats.platinums"),
            }}
          >
            {list.map((row) => (
              <YearsRow
                key={row.year}
                year={
                  <YearRouterLink to="/stats/$year" params={{ year: String(row.year) }}>
                    {row.year}
                  </YearRouterLink>
                }
                hours={
                  row.minutes === null
                    ? null
                    : {
                        text: formatHours(t, language, row.minutes),
                        fraction: row.minutes / longest,
                      }
                }
                noHours={t("stats.noData")}
                completed={
                  <CoverRun
                    count={number.format(row.completed)}
                    {...covers(row, STATS_YEAR_COVERS)}
                  />
                }
                platinums={row.platinums > 0 ? number.format(row.platinums) : "—"}
              />
            ))}
          </YearsTable>
        </WideOnly>
        <NarrowOnly>
          <YearCards>
            {list.map((row) => {
              const { covers: shown, more } = covers(row, NARROW_COVERS);
              return (
                <YearCardRouterLink
                  key={row.year}
                  to="/stats/$year"
                  params={{ year: String(row.year) }}
                  year={String(row.year)}
                  summary={[
                    t("stats.completedCount", { count: row.completed }),
                    ...(row.minutes === null ? [] : [formatHours(t, language, row.minutes)]),
                    ...(row.platinums > 0
                      ? [t("stats.platinumCount", { count: row.platinums })]
                      : []),
                  ].join(" · ")}
                  covers={
                    shown.length > 0 ? (
                      <CoverRun covers={shown.map((c) => ({ ...c, name: "" }))} more={more} />
                    ) : null
                  }
                />
              );
            })}
          </YearCards>
        </NarrowOnly>
        <StatsNote>{sourceLine(t, language, data.hoursSince)}</StatsNote>
      </>
    );
  };

  return (
    <StatsSection id="stats-years" title={t("stats.years")} ruled>
      {years === null ? failed : content(years)}
    </StatsSection>
  );
}

function Lists({
  data,
  failedBlock,
}: {
  data: Overview;
  failedBlock: (block: StatsBlock) => ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { topGames, genres, platforms } = data;
  // Without hours there is nothing to rank or share out.
  if (topGames?.length === 0 && genres?.length === 0 && platforms?.length === 0) return null;
  const share = (value: number) =>
    t("stats.share", { value: new Intl.NumberFormat(language).format(value) });
  const largest = (list: { minutes: number }[]) =>
    Math.max(...list.map(({ minutes }) => minutes), 1);

  return (
    <StatsColumns>
      <StatsSection id="stats-top" title={t("stats.topGames")}>
        {topGames === null ? (
          failedBlock("topGames")
        ) : (
          <RankList>
            {topGames.map(({ game, minutes }, index) => (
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
                fraction={minutes / largest(topGames)}
                wideOnly={index >= NARROW_TOP}
              />
            ))}
          </RankList>
        )}
      </StatsSection>
      <StatsColumn>
        {genres?.length === 0 ? null : (
          <StatsSection id="stats-genres" title={t("stats.genres")}>
            {genres === null ? (
              failedBlock("genres")
            ) : (
              <MeterRows>
                {genres.map(({ genre, minutes, share: part }) => (
                  <MeterRow
                    key={genre ?? ""}
                    label={
                      genre === null
                        ? t("stats.otherGenres")
                        : t(`genres.${genre}`, { defaultValue: genre })
                    }
                    value={formatHours(t, language, minutes)}
                    share={share(part)}
                    fraction={minutes / largest(genres)}
                  />
                ))}
              </MeterRows>
            )}
          </StatsSection>
        )}
        {platforms?.length === 0 ? null : (
          <StatsSection id="stats-platforms" title={t("stats.platforms")}>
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
                        // The name beside it says the same.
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
        )}
      </StatsColumn>
    </StatsColumns>
  );
}
