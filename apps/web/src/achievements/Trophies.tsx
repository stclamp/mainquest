import type { AchievementItem, AchievementSet, ConnectionProvider } from "@mainquest/contracts";
import {
  AchievementAnnounce,
  AchievementFilter,
  AchievementFilters,
  AchievementHeading,
  AchievementList,
  AchievementRow,
  AchievementSection,
  AchievementSkeleton,
  MutedText,
  TextButton,
} from "@mainquest/ui";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { SectionFailed } from "../admin/SectionFailed.js";
import type { ApiClient } from "../api.js";
import { useApi } from "../auth/session.js";
import { IMPORT_POLL_MS } from "../connections/queries.js";
import { useDelayed } from "../shell/useDelayed.js";

/** A quick answer never flashes a placeholder. */
const SKELETON_DELAY_MS = 200;

/** Where the summary under the hours points. */
export const TROPHIES_ANCHOR = "trophies";

/** Long sets show this many at first: a few games have hundreds. */
export const FIRST_ROWS = 100;

type Filter = "all" | "earned" | "missing";
const FILTERS: Filter[] = ["all", "earned", "missing"];

const isShown = (filter: Filter, item: AchievementItem) =>
  filter === "all" || (filter === "earned") === item.earned;

function achievementsOptions(api: ApiClient, gameId: string, language: "en" | "ru") {
  return queryOptions({
    queryKey: ["connections", "achievements", gameId, language],
    queryFn: () => api.connections.achievements({ gameId, language }),
    retry: false,
    // Asked again only while a list is on its way from Sony.
    refetchInterval: ({ state }) =>
      (state.data?.sets ?? []).some(
        ({ state: list, refreshing }) => list === "loading" || refreshing,
      )
        ? IMPORT_POLL_MS
        : false,
  });
}

/** Sets of one name differ by platform (PS4 and PS5); a collection's sets by their names. */
function labelsOf(sets: AchievementSet[]): Map<string, string> {
  const sameName = new Set(sets.map(({ name }) => name)).size === 1;
  return new Map(
    sets.map((set) => [set.id, sameName ? set.platform.replaceAll(",", ", ") : set.name]),
  );
}

function useFormats() {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const number = new Intl.NumberFormat(language);
  const percent = new Intl.NumberFormat(language, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const thisYear = new Date().getFullYear();
  const day = (at: Date, long: boolean) =>
    new Intl.DateTimeFormat(language, {
      day: "numeric",
      month: long ? "long" : "short",
      ...(at.getFullYear() === thisYear ? {} : { year: "numeric" }),
    }).format(at);
  return {
    t,
    count: (earned: number, total: number) =>
      t("achievements.count", { earned: number.format(earned), total: number.format(total) }),
    number,
    rate: (rate: number) => percent.format(rate / 100),
    day,
  };
}

type Formats = ReturnType<typeof useFormats>;

function rowOf(item: AchievementItem, formats: Formats, revealed: boolean, onReveal: () => void) {
  const { t, rate, day } = formats;
  const type = item.type === null ? null : t(`achievements.type.${item.type}`);
  const rarity = item.rate === null ? null : rate(item.rate);
  const earnedAt = item.earnedAt === null ? null : new Date(item.earnedAt);
  const concealed = item.hidden && !item.earned && !revealed;
  const facts = [type, rarity].flatMap((fact) => (fact === null ? [] : [fact]));
  const spoken = [
    concealed ? t("achievements.hidden") : item.name,
    ...(type === null ? [] : [type]),
    ...(rarity === null ? [] : [t("achievements.rateSpoken", { rate: rarity })]),
    !item.earned
      ? t("achievements.notEarned")
      : earnedAt === null
        ? t("achievements.earned")
        : t("achievements.earnedOn", { date: day(earnedAt, true) }),
  ].join(", ");
  return (
    <AchievementRow
      key={item.id}
      iconUrl={item.iconUrl}
      name={item.name}
      detail={item.detail}
      facts={facts}
      earned={item.earned}
      earnedOn={earnedAt === null ? null : day(earnedAt, false)}
      label={spoken}
      {...(concealed
        ? {
            concealed: {
              title: t("achievements.hidden"),
              reveal: t("achievements.reveal"),
              revealLabel: t("achievements.revealLabel"),
              onReveal,
            },
          }
        : {})}
    />
  );
}

function SetStatus({ set }: { set: AchievementSet }) {
  const { t } = useTranslation();
  if (set.state === "loading") {
    return (
      <>
        <MutedText>{t("achievements.loading")}</MutedText>
        <AchievementSkeleton />
      </>
    );
  }
  if (set.state === "ready") return null;
  return <MutedText>{t(`achievements.state.${set.state}`)}</MutedText>;
}

function SetList({
  set,
  filter,
  formats,
  heading,
}: {
  set: AchievementSet;
  filter: Filter;
  formats: Formats;
  heading: string | null;
}) {
  const { t } = formats;
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const all = set.groups.flatMap(({ achievements }) => achievements);
  const total = all.filter((item) => isShown(filter, item)).length;
  let room = showAll ? Infinity : FIRST_ROWS;

  const groups = set.groups.flatMap((group) => {
    const items = group.achievements.filter((item) => isShown(filter, item)).slice(0, room);
    room -= items.length;
    return items.length === 0 ? [] : [{ group, items }];
  });

  return (
    <>
      {heading === null ? null : (
        <AchievementHeading level={3} name={heading} count={formats.count(set.earned, set.total)} />
      )}
      {set.state !== "ready" ? <SetStatus set={set} /> : null}
      {groups.map(({ group, items }) => (
        <div key={group.id}>
          {group.name === null ? null : (
            <AchievementHeading
              level={heading === null ? 3 : 4}
              name={group.name}
              count={formats.count(
                group.achievements.filter(({ earned }) => earned).length,
                group.achievements.length,
              )}
            />
          )}
          <AchievementList>
            {items.map((item) =>
              rowOf(item, formats, revealed.has(item.id), () => {
                setRevealed((before) => new Set(before).add(item.id));
              }),
            )}
          </AchievementList>
        </div>
      ))}
      {!showAll && total > FIRST_ROWS ? (
        <TextButton
          onClick={() => {
            setShowAll(true);
          }}
        >
          {t("achievements.showAll", { n: formats.number.format(total) })}
        </TextButton>
      ) : null}
    </>
  );
}

function titleOf(t: TFunction, provider: ConnectionProvider | undefined) {
  return t("achievements.title", { context: provider ?? "psn" });
}

/** Every trophy of the game, one by one, from each set it came with. */
export function Trophies({ gameId }: { gameId: string }) {
  const { api } = useApi();
  const { i18n } = useTranslation();
  const language = i18n.language === "ru" ? "ru" : "en";
  const query = useQuery(achievementsOptions(api, gameId, language));
  const formats = useFormats();
  const { t } = formats;
  const [filter, setFilter] = useState<Filter>("all");
  // Said once when the person picks a filter, and once when a list that was loading arrives.
  const [filterPicked, setFilterPicked] = useState(false);
  const [wasLoading, setWasLoading] = useState(false);
  const showSkeleton = useDelayed(query.isPending, SKELETON_DELAY_MS);

  const sets = query.data?.sets ?? [];
  const provider = sets[0]?.provider;
  const title = titleOf(t, provider);

  if (query.data === undefined) {
    return (
      <AchievementSection id={TROPHIES_ANCHOR} title={title} summary={null}>
        {query.isPending ? (
          showSkeleton ? (
            <AchievementSkeleton />
          ) : null
        ) : (
          <SectionFailed onRetry={() => void query.refetch()} />
        )}
      </AchievementSection>
    );
  }
  if (sets.length === 0) return null;

  const items = sets.flatMap(({ groups }) => groups.flatMap(({ achievements }) => achievements));
  const earned = items.filter((item) => item.earned).length;
  const counts: Record<Filter, number> = {
    all: items.length,
    earned,
    missing: items.length - earned,
  };
  const ready = items.length > 0;
  const labels = labelsOf(sets);
  const loading = sets.some(({ state }) => state === "loading");
  if (loading && !wasLoading) setWasLoading(true);
  const announcement = loading
    ? t("achievements.loading")
    : filterPicked
      ? t("achievements.shown", { n: formats.number.format(counts[filter]) })
      : wasLoading && ready
        ? t("achievements.loaded", { n: formats.number.format(items.length) })
        : "";

  return (
    <AchievementSection
      id={TROPHIES_ANCHOR}
      title={title}
      summary={ready ? formats.count(earned, items.length) : null}
    >
      {ready ? (
        <AchievementFilters label={t("achievements.filters")}>
          {FILTERS.map((name) => (
            <AchievementFilter
              key={name}
              pressed={filter === name}
              onClick={() => {
                setFilter(name);
                setFilterPicked(true);
              }}
            >
              {t(`achievements.filter.${name}`, { n: formats.number.format(counts[name]) })}
            </AchievementFilter>
          ))}
        </AchievementFilters>
      ) : null}
      <AchievementAnnounce>{announcement}</AchievementAnnounce>
      {ready && counts[filter] === 0 ? (
        <MutedText>
          {t(filter === "earned" ? "achievements.noneEarned" : "achievements.allEarned")}
        </MutedText>
      ) : null}
      {sets.map((set) => (
        <SetList
          key={set.id}
          set={set}
          filter={filter}
          formats={formats}
          heading={sets.length > 1 ? (labels.get(set.id) ?? set.name) : null}
        />
      ))}
    </AchievementSection>
  );
}
