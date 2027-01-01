import type {
  AchievementItem,
  AchievementSet,
  ConnectionProvider,
  LibraryEntry,
} from "@mainquest/contracts";
import {
  AchievementAnchor,
  AchievementAnnounce,
  AchievementCount,
  AchievementFilter,
  AchievementFilters,
  AchievementGrid,
  AchievementHeading,
  AchievementLayout,
  AchievementPanel,
  AchievementProgress,
  AchievementSection,
  AchievementSkeleton,
  AchievementTab,
  AchievementTabs,
  AchievementTile,
  AchievementTools,
  MutedText,
  RareItem,
  RareList,
  TextButton,
} from "@mainquest/ui";
import { trophySetPlatforms } from "@mainquest/domain";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { SectionFailed } from "../admin/SectionFailed.js";
import type { ApiClient } from "../api.js";
import { useApi } from "../auth/session.js";
import { IMPORT_POLL_MS } from "../connections/queries.js";
import { useDelayed } from "../shell/useDelayed.js";

/** A quick answer never flashes a placeholder. */
const SKELETON_DELAY_MS = 200;
/** Long enough for the browser to have followed the link to the section. */
const SCROLL_SETTLE_MS = 50;

/** The section, and the old address the trophies had, both lead here. */
export const ACHIEVEMENTS_ANCHOR = "achievements";
export const TROPHIES_ANCHOR = "trophies";
export const anchorOf = (provider: ConnectionProvider) =>
  provider === "psn" ? TROPHIES_ANCHOR : ACHIEVEMENTS_ANCHOR;

/** Long sets show this many icons at first: a few games have more than a thousand. */
export const FIRST_TILES = 200;

type Filter = "all" | "earned" | "missing";
const FILTERS: Filter[] = ["all", "earned", "missing"];
type Order = "list" | "rare" | "date";
const ORDERS: Order[] = ["list", "rare", "date"];

type Summary = NonNullable<LibraryEntry>["trophies"][number];

/** What the progress strip asks of the section: open this set, and maybe show this one. */
export interface AchievementRequest {
  key: string;
  itemId: string | null;
  /** Tells a second click on the same line from the first. */
  n: number;
}

export const keyOf = (provider: ConnectionProvider, id: string) => `${provider}:${id}`;

export function achievementsOptions(api: ApiClient, gameId: string, language: "en" | "ru") {
  return queryOptions({
    queryKey: ["connections", "achievements", gameId, language],
    queryFn: () => api.connections.achievements({ gameId, language }),
    retry: false,
    // Asked again only while a list is on its way.
    refetchInterval: ({ state }) =>
      (state.data?.sets ?? []).some(
        ({ state: list, refreshing }) => list === "loading" || refreshing,
      )
        ? IMPORT_POLL_MS
        : false,
  });
}

export function useAchievements(gameId: string) {
  const { api } = useApi();
  const { i18n } = useTranslation();
  return useQuery(achievementsOptions(api, gameId, i18n.language === "ru" ? "ru" : "en"));
}

const PLATFORMS: Record<string, string> = {
  PS5: "PlayStation 5",
  PS4: "PlayStation 4",
  PS3: "PlayStation 3",
  PSVITA: "PS Vita",
  PSPC: "PC",
};

type Named = Pick<AchievementSet, "provider" | "name" | "platform">;

const ORDER: ConnectionProvider[] = ["steam", "psn", "xbox", "epic"];

/**
 * Steam first, then PlayStation, Xbox and Epic Games. A set of PlayStation is named by its platform, unless
 * the sets of one game have names of their own (a collection); two Steam apps, Xbox titles or
 * Epic games by their own names.
 */
export function ordered<T extends Named>(sets: T[]): T[] {
  return ORDER.flatMap((provider) => sets.filter((set) => set.provider === provider));
}

export function labelOf(set: Named, sets: Named[]): string {
  const same = sets.filter(({ provider }) => provider === set.provider);
  if (set.provider === "steam") return same.length > 1 ? set.name : "Steam";
  if (set.provider === "xbox") return same.length > 1 ? set.name : "Xbox";
  if (set.provider === "epic") return same.length > 1 ? set.name : "Epic Games";
  if (new Set(same.map(({ name }) => name)).size > 1) return set.name;
  const words = trophySetPlatforms(set.platform).map((part) => PLATFORMS[part] ?? part);
  return words.length > 0 ? words.join(", ") : set.name;
}

/** Sony counts PlayStation progress by points, so its own number wins over earned / total. */
export function progressOf(set: Pick<AchievementSet, "earned" | "total">, summary?: Summary) {
  if (summary) return summary.progress;
  return set.total === 0 ? 0 : Math.floor((set.earned / set.total) * 100);
}

/** The most recent unlock of all the sets, for the strip and to pick the set opened first. */
export function latestOf(sets: AchievementSet[]) {
  let latest: { set: AchievementSet; item: AchievementItem } | null = null;
  for (const set of sets) {
    for (const group of set.groups) {
      for (const item of group.achievements) {
        if (!item.earned || item.earnedAt === null) continue;
        if (latest === null || item.earnedAt > (latest.item.earnedAt ?? "")) {
          latest = { set, item };
        }
      }
    }
  }
  return latest;
}

type SayKey =
  | "achievements.filters"
  | "achievements.allEarned"
  | "achievements.notEarned"
  | "achievements.earned"
  | "achievements.earnedOn"
  | "achievements.hidden"
  | "achievements.revealLabel"
  | "achievements.loading"
  | "achievements.loaded"
  | "achievements.panelEarnedOn"
  | "achievements.panelEarned"
  | "achievements.panelNotEarned"
  | `achievements.state.${"waiting" | "failed" | "unavailable"}`;

export function useFormats() {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const number = new Intl.NumberFormat(language);
  const percent = new Intl.NumberFormat(language, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const thisYear = new Date().getFullYear();
  return {
    t,
    number,
    /**
     * Words that differ between trophies and achievements, in Russian by gender too. Xbox and Epic
     * Games have achievements, as Steam does; only what names the service is their own.
     */
    say: (provider: ConnectionProvider, key: SayKey, values: Record<string, string> = {}) => {
      if (provider === "psn") return t(key, values);
      const own = key.startsWith("achievements.state.");
      return t(key, { ...values, context: own ? provider : "steam" });
    },
    /** Gamerscore on Xbox, XP on Epic Games: the same in every language. */
    points: (provider: ConnectionProvider, points: number) =>
      t("achievements.points", { context: provider, points: number.format(points) }),
    rate: (rate: number) => percent.format(rate / 100),
    /** "18 Oct", with the year only when it isn't this one. */
    day: (at: Date) =>
      new Intl.DateTimeFormat(language, {
        day: "numeric",
        month: "long",
        ...(at.getFullYear() === thisYear ? {} : { year: "numeric" }),
      }).format(at),
    /** Always with the year: it stands alone, away from any list. */
    fullDay: (at: Date) => {
      const parts = new Intl.DateTimeFormat(language, {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).formatToParts(at);
      // Some languages add a word for "year" after the number, which a date on its own can do without.
      const last = parts.findLastIndex(({ type }) => type === "year");
      return parts
        .slice(0, last + 1)
        .map(({ value }) => value)
        .join("");
    },
    count: (earned: number, total: number) =>
      t("achievements.count", { earned: number.format(earned), total: number.format(total) }),
  };
}

type Formats = ReturnType<typeof useFormats>;

function spokenOf(set: AchievementSet, item: AchievementItem, concealed: boolean, f: Formats) {
  const { t, say, rate, day, points } = f;
  const type = item.type === null ? null : t(`achievements.type.${item.type}`);
  return [
    concealed ? say(set.provider, "achievements.hidden") : item.name,
    ...(type === null ? [] : [type]),
    ...(item.points === null ? [] : [points(set.provider, item.points)]),
    ...(item.rate === null ? [] : [t("achievements.rateSpoken", { rate: rate(item.rate) })]),
    !item.earned
      ? say(set.provider, "achievements.notEarned")
      : item.earnedAt === null
        ? say(set.provider, "achievements.earned")
        : say(set.provider, "achievements.earnedOn", { date: day(new Date(item.earnedAt)) }),
  ].join(", ");
}

const isShown = (filter: Filter, item: AchievementItem) =>
  filter === "all" || (filter === "earned") === item.earned;

/** Earned newest first, earned on an unknown day after them, then the rest in the set's order. */
function sorter(order: Order, position: Map<string, number>) {
  const at = (item: AchievementItem) => position.get(item.id) ?? 0;
  if (order === "rare") {
    return (a: AchievementItem, b: AchievementItem) =>
      (a.rate ?? Infinity) - (b.rate ?? Infinity) || at(a) - at(b);
  }
  if (order === "date") {
    const rank = (item: AchievementItem) => (!item.earned ? 2 : item.earnedAt === null ? 1 : 0);
    return (a: AchievementItem, b: AchievementItem) =>
      rank(a) - rank(b) || (b.earnedAt ?? "").localeCompare(a.earnedAt ?? "") || at(a) - at(b);
  }
  return (a: AchievementItem, b: AchievementItem) => at(a) - at(b);
}

function SetStatus({ set, f }: { set: AchievementSet; f: Formats }) {
  if (set.state === "loading") {
    return (
      <>
        <MutedText>{f.say(set.provider, "achievements.loading")}</MutedText>
        <AchievementSkeleton />
      </>
    );
  }
  if (set.state === "ready") return null;
  return <MutedText>{f.say(set.provider, `achievements.state.${set.state}`)}</MutedText>;
}

/** PlayStation has trophies, the others achievements; a game with both kinds names both. */
export function titleKey(providers: ConnectionProvider[]) {
  const trophies = providers.includes("psn");
  const achievements = providers.some((provider) => provider !== "psn");
  if (trophies && achievements) return "both";
  return trophies ? "psn" : "steam";
}

/**
 * Every trophy and achievement of the game, one set at a time: a game from Steam and
 * PlayStation used to list both one under the other, which took long to scroll past.
 */
export function Achievements({
  gameId,
  summaries,
  request,
}: {
  gameId: string;
  summaries: Summary[];
  request: AchievementRequest | null;
}) {
  const query = useAchievements(gameId);
  const f = useFormats();
  const { t, number, say } = f;
  const [tab, setTab] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [order, setOrder] = useState<Order>("list");
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // On a phone the panel comes up once an icon is tapped, and goes again on request.
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(new Set());
  // Said once when the person picks a filter, and once when a list that was loading arrives.
  const [filterPicked, setFilterPicked] = useState(false);
  const [wasLoading, setWasLoading] = useState<string | null>(null);
  // An address that names the section asks for that service's set, like a line of the strip.
  const [asked] = useState(() =>
    typeof window === "undefined" ? "" : window.location.hash.slice(1),
  );
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const revealButton = useRef<HTMLButtonElement>(null);
  // A hidden one picked: its reveal button sits after the whole grid, too far to reach by Tab.
  const [toReveal, setToReveal] = useState(0);
  useEffect(() => {
    if (toReveal > 0) revealButton.current?.focus();
  }, [toReveal]);
  const showSkeleton = useDelayed(query.isPending, SKELETON_DELAY_MS);

  const [handled, setHandled] = useState(0);
  if (request !== null && request.n !== handled) {
    setHandled(request.n);
    setTab(request.key);
    setFilter("all");
    setSelected(request.itemId);
    setPreview(null);
    setOpen(request.itemId !== null);
    setFilterPicked(false);
    // The one asked for may sit past the first icons of a long set.
    if (request.itemId !== null) setShowAll((before) => new Set(before).add(request.key));
  }

  const sets = ordered(query.data?.sets ?? []);
  const providers = [...new Set((sets.length > 0 ? sets : summaries).map((s) => s.provider))];
  const title = t("achievements.title", { context: titleKey(providers) });

  const focusTile = (id: string | null) => {
    if (id !== null) tiles.current.get(id)?.focus();
  };
  const closePanel = () => {
    setOpen(false);
    focusTile(selected);
  };

  // A request from the strip may pick a tile that only now exists. The link's own jump to the
  // section comes after the click, so the tile is brought into view once that has happened.
  useEffect(() => {
    const id = request?.itemId;
    if (!id) return;
    const timer = setTimeout(() => {
      tiles.current.get(id)?.scrollIntoView({ block: "center" });
    }, SCROLL_SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [request]);

  if (query.data === undefined) {
    return (
      <AchievementSection id={ACHIEVEMENTS_ANCHOR} title={title} aside={null}>
        <AchievementAnchor id={TROPHIES_ANCHOR} />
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

  const latest = latestOf(sets);
  const fallback = latest ? keyOf(latest.set.provider, latest.set.id) : null;
  const hashed: ConnectionProvider[] =
    asked === ACHIEVEMENTS_ANCHOR
      ? ["steam", "xbox", "epic"]
      : asked === TROPHIES_ANCHOR
        ? ["psn"]
        : [];
  const current =
    sets.find((set) => keyOf(set.provider, set.id) === tab) ??
    sets.find((set) => hashed.includes(set.provider)) ??
    sets.find((set) => keyOf(set.provider, set.id) === fallback) ??
    sets[0];
  if (current === undefined) return null;
  const currentKey = keyOf(current.provider, current.id);
  const summaryOf = (set: AchievementSet) =>
    summaries.find(({ provider, setId }) => provider === set.provider && setId === set.id);

  const items = current.groups.flatMap(({ achievements }) => achievements);
  const position = new Map(items.map((item, index) => [item.id, index]));
  const earned = items.filter((item) => item.earned).length;
  const counts: Record<Filter, number> = {
    all: items.length,
    earned,
    missing: items.length - earned,
  };
  const ready = items.length > 0;
  // Only the open set speaks: another one arriving in the background must not drown a filter.
  const loading = current.state === "loading";
  if (loading && wasLoading !== currentKey) setWasLoading(currentKey);
  const announcement = loading
    ? say(current.provider, "achievements.loading")
    : filterPicked
      ? t("achievements.shown", { n: number.format(counts[filter]) })
      : wasLoading === currentKey && ready
        ? say(current.provider, "achievements.loaded", { n: number.format(items.length) })
        : "";

  const isConcealed = (item: AchievementItem) =>
    item.hidden && !item.earned && !revealed.has(item.id);
  const reveal = (item: AchievementItem) => {
    setRevealed((before) => new Set(before).add(item.id));
    setSelected(item.id);
    focusTile(item.id);
  };
  const choose = (item: AchievementItem) => {
    setSelected(item.id);
    setOpen(true);
    if (isConcealed(item)) setToReveal((n) => n + 1);
  };

  const sort = sorter(order, position);
  let room = showAll.has(currentKey) ? Infinity : FIRST_TILES;
  const shownTotal = counts[filter];
  const groups = current.groups.flatMap((group) => {
    const shown = group.achievements
      .filter((item) => isShown(filter, item))
      .sort(sort)
      .slice(0, room);
    room -= shown.length;
    return shown.length === 0 ? [] : [{ group, shown }];
  });

  const latestHere = latestOf([current]);
  // Unless one was picked, the panel describes something the grid shows under this filter.
  const latestShown = latestHere && isShown(filter, latestHere.item) ? latestHere.item : undefined;
  const panelItem =
    items.find(({ id }) => id === preview) ??
    items.find(({ id }) => id === selected) ??
    latestShown ??
    groups[0]?.shown[0];

  const rare = items
    .filter((item) => item.earned && item.rate !== null)
    .sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0))
    .slice(0, 4);

  const summary = summaryOf(current);
  const progress = progressOf(current, summary);

  return (
    <AchievementSection
      id={ACHIEVEMENTS_ANCHOR}
      title={title}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) closePanel();
      }}
      aside={
        sets.length > 1 ? (
          <AchievementTabs label={t("achievements.sets")}>
            {sets.map((set) => {
              const key = keyOf(set.provider, set.id);
              return (
                <AchievementTab
                  key={key}
                  pressed={key === currentKey}
                  count={`${number.format(set.earned)}/${number.format(set.total)}`}
                  onClick={() => {
                    setTab(key);
                    setFilter("all");
                    // A new set speaks for itself once, and a filter picked on the last one is forgotten.
                    setFilterPicked(false);
                    setWasLoading(null);
                    setSelected(null);
                    setPreview(null);
                    setOpen(false);
                  }}
                >
                  {labelOf(set, sets)}
                </AchievementTab>
              );
            })}
          </AchievementTabs>
        ) : (
          <AchievementCount>{f.count(current.earned, current.total)}</AchievementCount>
        )
      }
    >
      <AchievementAnchor id={TROPHIES_ANCHOR} />
      <AchievementProgress value={progress}>
        {t("progress.count", {
          earned: number.format(current.earned),
          total: number.format(current.total),
          progress: number.format(progress),
        })}
      </AchievementProgress>
      <AchievementAnnounce>{announcement}</AchievementAnnounce>
      {current.state !== "ready" ? <SetStatus set={current} f={f} /> : null}
      {rare.length > 0 ? (
        <RareList title={t("achievements.rarest")}>
          {rare.map((item) => (
            <RareItem
              key={item.id}
              iconUrl={item.iconUrl}
              name={item.name}
              rate={t("achievements.rate", { rate: f.rate(item.rate ?? 0) })}
              label={spokenOf(current, item, false, f)}
              onClick={() => {
                choose(item);
              }}
            />
          ))}
        </RareList>
      ) : null}
      {ready ? (
        <AchievementLayout
          tools={
            <AchievementTools>
              <AchievementFilters label={say(current.provider, "achievements.filters")}>
                {FILTERS.map((name) => (
                  <AchievementFilter
                    key={name}
                    pressed={filter === name}
                    onClick={() => {
                      setFilter(name);
                      setFilterPicked(true);
                    }}
                  >
                    {t(`achievements.filter.${name}`, { n: number.format(counts[name]) })}
                  </AchievementFilter>
                ))}
              </AchievementFilters>
              <AchievementFilters label={t("achievements.orderLabel")}>
                {ORDERS.map((name) => (
                  <AchievementFilter
                    key={name}
                    pressed={order === name}
                    onClick={() => {
                      setOrder(name);
                    }}
                  >
                    {t(`achievements.order.${name}`)}
                  </AchievementFilter>
                ))}
              </AchievementFilters>
            </AchievementTools>
          }
          panel={
            panelItem === undefined || shownTotal === 0 ? null : (
              <Panel
                set={current}
                item={panelItem}
                concealed={isConcealed(panelItem)}
                open={open}
                f={f}
                onReveal={() => {
                  reveal(panelItem);
                }}
                onClose={closePanel}
                revealRef={revealButton}
              />
            )
          }
        >
          {shownTotal === 0 ? (
            <MutedText>
              {filter === "earned"
                ? t("achievements.noneEarned")
                : say(current.provider, "achievements.allEarned")}
            </MutedText>
          ) : null}
          {groups.map(({ group, shown }) => (
            <div key={group.id}>
              {group.name === null ? null : (
                <AchievementHeading
                  name={group.name}
                  count={f.count(
                    group.achievements.filter((item) => item.earned).length,
                    group.achievements.length,
                  )}
                />
              )}
              <AchievementGrid>
                {shown.map((item) => {
                  const concealed = isConcealed(item);
                  return (
                    <AchievementTile
                      key={item.id}
                      ref={(element) => {
                        if (element) tiles.current.set(item.id, element);
                        else tiles.current.delete(item.id);
                      }}
                      iconUrl={item.iconUrl}
                      earned={item.earned}
                      concealed={concealed}
                      selected={item.id === selected}
                      label={spokenOf(current, item, concealed, f)}
                      onSelect={() => {
                        choose(item);
                      }}
                      onPreview={(on) => {
                        setPreview((before) => (on ? item.id : before === item.id ? null : before));
                      }}
                    />
                  );
                })}
              </AchievementGrid>
            </div>
          ))}
          {!showAll.has(currentKey) && shownTotal > FIRST_TILES ? (
            <TextButton
              onClick={() => {
                setShowAll((before) => new Set(before).add(currentKey));
              }}
            >
              {t("achievements.showAll", { n: number.format(shownTotal) })}
            </TextButton>
          ) : null}
        </AchievementLayout>
      ) : null}
    </AchievementSection>
  );
}

function Panel({
  set,
  item,
  concealed,
  open,
  f,
  onReveal,
  onClose,
  revealRef,
}: {
  revealRef: Ref<HTMLButtonElement>;
  set: AchievementSet;
  item: AchievementItem;
  concealed: boolean;
  open: boolean;
  f: Formats;
  onReveal: () => void;
  onClose: () => void;
}) {
  const { t, say, rate, fullDay, points } = f;
  const type = item.type === null ? null : t(`achievements.type.${item.type}`);
  const score = item.points === null ? null : points(set.provider, item.points);
  const share = item.rate === null ? null : t("achievements.rate", { rate: rate(item.rate) });
  const facts = [type, score, share].filter((part) => part !== null).join(" · ");
  // Steam keeps the description of a hidden achievement to itself until it is earned.
  const withheld = set.provider === "steam" && item.hidden && !item.earned && item.detail === "";
  const state = !item.earned
    ? say(set.provider, "achievements.panelNotEarned")
    : item.earnedAt === null
      ? say(set.provider, "achievements.panelEarned")
      : say(set.provider, "achievements.panelEarnedOn", {
          date: fullDay(new Date(item.earnedAt)),
        });

  return (
    <AchievementPanel
      label={t("achievements.panel")}
      iconUrl={item.iconUrl}
      concealed={concealed}
      name={concealed ? say(set.provider, "achievements.hidden") : item.name}
      detail={concealed || item.detail === "" ? null : item.detail}
      note={!concealed && withheld ? t("achievements.noHiddenDetail") : null}
      facts={facts === "" ? null : facts}
      state={state}
      reveal={
        concealed
          ? {
              text: t("achievements.reveal"),
              label: say(set.provider, "achievements.revealLabel"),
              onReveal,
              ref: revealRef,
            }
          : undefined
      }
      open={open}
      close={{ label: t("achievements.close"), onClose }}
    />
  );
}
