import {
  DiaryCover,
  DiaryCoverIcon,
  DiaryDayBlock,
  DiaryEvent,
  DiaryLine,
  DiaryLineItem,
  DiaryLines,
  DiaryMoreTile,
  DiaryQuote,
  DiarySetCard,
  DiaryTextButton,
  DiaryTile,
  DiaryTiles,
  DiaryTrophies,
  Stars,
} from "@mainquest/ui";
import type { TrophyTip } from "@mainquest/ui";
import { groupDayByGame, trophySetPlatforms } from "@mainquest/domain";
import type { DayGame } from "@mainquest/domain";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { countsOptions } from "../library/queries.js";
import { useCoverTint } from "../library/useCoverTint.js";
import { DiaryCoverRouterLink, TextRouterLink } from "../shell/links.js";
import {
  capitalize,
  formatDayParts,
  formatDuration,
  formatPeriod,
  formatShortDay,
  ordinal,
} from "./format.js";
import type { FeedDay, FeedItem } from "./queries.js";
import type { Note } from "./NoteDialog.js";

const PROVIDERS = { steam: "Steam", psn: "PlayStation", xbox: "Xbox", epic: "Epic Games" } as const;
/** PlayStation names a set's console briefly; the diary writes it out. */
const CONSOLES: Record<string, string> = {
  PS5: "PlayStation 5",
  PS4: "PlayStation 4",
  PS3: "PlayStation 3",
  PSVITA: "PlayStation Vita",
  PSPC: "PC",
};
export const consoleName = (platform: string) =>
  trophySetPlatforms(platform)
    .map((name) => CONSOLES[name] ?? name)
    .join(", ");

/** Tiles shown before "+N games" opens the rest of a day. */
const TILES_SHOWN = 6;
/** Icons under a tile before the rest become "+N": three rows of a tile's width. */
const ICONS_SHOWN = 15;

type Of<K extends FeedItem["kind"]> = Extract<FeedItem, { kind: K }>;
type Achievement = Of<"achievements">["items"][number];
type SetEvent = Of<"platinum"> | Of<"complete">;
type Game = Of<"played">["game"];

export interface Tips {
  open: string | null;
  set: (key: string | null) => void;
}

interface DayProps {
  day: FeedDay;
  tips: Tips;
  onEditNote: (note: Note, opener: HTMLElement) => void;
}

const isSet = (item: FeedItem): item is SetEvent =>
  item.kind === "platinum" || item.kind === "complete";

/** The game whose set was earned whole that day, whose cover the day lies on. */
export function fullOf(day: FeedDay): SetEvent | undefined {
  return day.items.find((item) => item.kind === "platinum") ?? day.items.find(isSet);
}

/** One tip open at a time across a whole feed. */
export function useTips(): Tips {
  const [open, set] = useState<string | null>(null);
  return { open, set };
}

function tipsOf(
  t: TFunction,
  language: string,
  date: string,
  scope: string,
  items: Achievement[],
): TrophyTip[] {
  const percent = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  return items.map((item) => ({
    key: `${date}:${scope}:${item.id}`,
    name: item.name,
    iconUrl: item.iconUrl,
    detail: item.detail,
    facts: [
      ...(item.type ? [t(`diary.type_${item.type as "bronze"}`, { defaultValue: "" })] : []),
      ...(item.earnedRate === null
        ? []
        : [t("diary.rate", { rate: percent.format(item.earnedRate) })]),
    ]
      .filter(Boolean)
      .join(" · "),
    earned: t("diary.earned", { date: formatShortDay(language, date) }),
  }));
}

/** What the card of a set earned whole says. */
function cardOf(t: TFunction, language: string, date: string, item: SetEvent) {
  const percent = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  if (item.kind === "platinum") {
    const platform = consoleName(item.platform);
    return {
      iconUrl: item.item.iconUrl,
      kicker: t("diary.cardPlatinum"),
      title: item.item.name,
      detail: item.item.detail,
      rarity:
        item.item.earnedRate === null
          ? undefined
          : capitalize(t("diary.rate", { rate: percent.format(item.item.earnedRate) })),
      footer: item.complete ? t("diary.setAll", { count: item.total, platform }) : platform,
    };
  }
  const { last } = item;
  return {
    iconUrl: last.iconUrl,
    kicker: item.provider === "steam" ? t("diary.cardSteam") : t("diary.cardTrophies"),
    title: t("diary.cardCount", {
      earned: new Intl.NumberFormat(language).format(item.earned),
      total: new Intl.NumberFormat(language).format(item.total),
    }),
    detail: [t("diary.lastWas", { name: last.name }), last.detail].filter(Boolean).join(" "),
    rarity:
      last.earnedRate === null
        ? undefined
        : t("diary.lastRate", { rate: percent.format(last.earnedRate) }),
    footer: t("diary.collected", { time: formatPeriod(t, item.firstOn, date) }),
  };
}

/** The word on a cover: what mattered most that day, short of the card that says platinum. */
function badgeOf(t: TFunction, events: FeedItem[]): string | undefined {
  const has = (test: (item: FeedItem) => boolean) => events.some(test);
  if (
    has(
      (i) =>
        (i.kind === "playthroughEnd" && i.result === "completed") ||
        (i.kind === "status" && i.status === "completed"),
    )
  ) {
    return t("diary.badge_completed");
  }
  if (
    has(
      (i) =>
        (i.kind === "playthroughEnd" && i.result === "dropped") ||
        (i.kind === "status" && i.status === "dropped"),
    )
  ) {
    return t("diary.badge_dropped");
  }
  if (
    has((i) => i.kind === "playthroughStart" || (i.kind === "status" && i.status === "playing"))
  ) {
    return t("diary.badge_started");
  }
  if (has((i) => i.kind === "platinum")) return t("diary.badge_platinum");
  return undefined;
}

const joinParts = (...parts: (string | null | undefined)[]) =>
  parts.filter((part): part is string => Boolean(part)).join(" · ");

function playthroughLine(t: TFunction, item: Of<"playthroughEnd">, lower = false): string {
  const word = ordinal(t, item.number);
  const nth = lower ? word : capitalize(word);
  return joinParts(
    item.days === null
      ? t("diary.ordinalDetail", { nth })
      : t("diary.inDays", { nth, count: item.days }),
    item.platformName,
  );
}

function achievementsLine(t: TFunction, item: Of<"achievements">): string {
  const psn = item.provider === "psn";
  const [only] = item.items;
  return item.items.length === 1 && only
    ? t(psn ? "diary.trophy" : "diary.achievement", { name: only.name })
    : t(psn ? "diary.trophies" : "diary.achievements", { count: item.items.length });
}

function GameLink({ game, children }: { game: Game; children: ReactNode }) {
  return (
    <Link to="/games/$gameId" params={{ gameId: game.gameId }}>
      {children}
    </Link>
  );
}

/** A day of the whole diary: its games as tiles, the person's words under them. */
export function DayTiles({ day, tips, onEditNote }: DayProps) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const groups = groupDayByGame(day.items);
  const many = day.items.filter((item): item is Of<"many"> => item.kind === "many");
  const imports = day.items.filter((item): item is Of<"imported"> => item.kind === "imported");
  const { api } = useApi();
  // Once everything is sorted the link would lead to an empty list.
  const hasUnsorted = Boolean(useQuery(countsOptions(api)).data?.unsorted);
  const notes = day.items.filter((item): item is Of<"note"> => item.kind === "note" && !!item.text);

  const tiles: ReactNode[] = [
    ...groups.map((group) => (
      <GameTile
        key={group.gameId}
        group={group}
        date={day.date}
        tips={tips}
        onEditNote={onEditNote}
      />
    )),
    ...many.map((item) => <ManyTile key={`many:${item.status}`} item={item} />),
  ];
  const hidden = tiles.length - TILES_SHOWN;
  const folded = hidden > 0 && !all;
  // The button pressed goes away either way, so the focus moves on to what it opened or closed.
  const list = useRef<HTMLUListElement>(null);
  const [focusAfter, setFocusAfter] = useState<"opened" | "closed" | null>(null);
  useEffect(() => {
    if (focusAfter === null) return;
    const items = list.current?.children;
    const target =
      focusAfter === "opened"
        ? items
            ?.item(TILES_SHOWN)
            ?.querySelector<HTMLElement>("a[href]:not([tabindex='-1']), button")
        : items?.item(TILES_SHOWN)?.querySelector<HTMLElement>("button");
    target?.focus();
    setFocusAfter(null);
  }, [focusAfter]);

  return (
    <>
      <DiaryTiles ref={list}>
        {folded ? tiles.slice(0, TILES_SHOWN) : tiles}
        {folded ? (
          <DiaryMoreTile
            label={t("diary.moreGames", { count: hidden })}
            expanded={false}
            onClick={() => {
              setAll(true);
              setFocusAfter("opened");
            }}
          />
        ) : null}
      </DiaryTiles>
      {all ? (
        <DiaryLine>
          <DiaryTextButton
            aria-expanded="true"
            onClick={() => {
              setAll(false);
              setFocusAfter("closed");
            }}
          >
            {t("diary.hideNames")}
          </DiaryTextButton>
        </DiaryLine>
      ) : null}
      {notes.map((note) => (
        <DiaryQuote
          key={note.id}
          cover={<DiaryCover src={note.game.coverUrl} size="mini" />}
          text={note.text}
          moreLabel={t("diary.showAll")}
          meta={
            <>
              {joinParts(
                note.game.name,
                note.minutes === null ? null : formatDuration(t, note.minutes),
                note.platformName,
              )}
              {" · "}
              <DiaryTextButton
                onClick={(event) => {
                  onEditNote({ ...note, date: day.date }, event.currentTarget);
                }}
              >
                {t("diary.edit")}
              </DiaryTextButton>
            </>
          }
        />
      ))}
      {imports.map((item) => (
        <DiaryLine key={item.provider}>
          {t(`diary.imported_${item.provider}`, { count: item.count })}
          {hasUnsorted ? (
            <>
              {" · "}
              <TextRouterLink to="/" search={{ status: "unsorted" }}>
                {t("diary.sortThem")}
              </TextRouterLink>
            </>
          ) : null}
        </DiaryLine>
      ))}
    </>
  );
}

function GameTile({
  group,
  date,
  tips,
  onEditNote,
}: {
  group: DayGame<FeedItem>;
  date: string;
  tips: Tips;
  onEditNote: (note: Note, opener: HTMLElement) => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const events = group.events;
  const first = events[0];
  if (!first || !("game" in first)) return null;
  const game = first.game;
  const card = events.find(isSet);
  const played = events.filter((item): item is Of<"played"> => item.kind === "played");
  const sources = [...new Set(played.map((item) => PROVIDERS[item.provider]))];
  const lines: ReactNode[] = [];
  const icons: TrophyTip[] = [];

  for (const item of events) {
    switch (item.kind) {
      case "playthroughEnd":
        lines.push(playthroughLine(t, item));
        break;
      case "playthroughStart":
        lines.push(
          joinParts(t("diary.started", { nth: ordinal(t, item.number) }), item.platformName),
        );
        break;
      case "status":
        if (item.status !== "playing" && item.status !== "completed" && item.status !== "dropped") {
          lines.push(t(`library.status.${item.status}`));
        }
        break;
      case "added":
        lines.push(t("diary.added", { status: t(`library.status.${item.status}`) }));
        break;
      case "rated":
        lines.push(
          <Stars
            value={item.rating}
            label={t("library.ratingValue", {
              value: new Intl.NumberFormat(language).format(item.rating / 2),
            })}
          />,
        );
        break;
      case "note":
        if (!item.text) {
          lines.push(
            <>
              {joinParts(t("diary.note"), item.platformName)}
              {" · "}
              <DiaryTextButton
                onClick={(event) => {
                  onEditNote({ ...item, date }, event.currentTarget);
                }}
              >
                {t("diary.edit")}
              </DiaryTextButton>
            </>,
          );
        }
        break;
      case "achievements": {
        const scope = `${game.gameId}:${item.platform}`;
        const items =
          card?.kind === "complete" ? item.items.filter((a) => a.id !== card.last.id) : item.items;
        if (!card) lines.push(joinParts(achievementsLine(t, item), consoleName(item.platform)));
        icons.push(...tipsOf(t, language, date, scope, items));
        break;
      }
      default:
        break;
    }
  }
  const shownIcons = icons.slice(0, ICONS_SHOWN);
  const rest = icons.length - shownIcons.length;
  const minutes = group.minutes;

  return (
    <DiaryTile
      cover={
        // The name below is the same link, and the one a keyboard and a reader get.
        <DiaryCoverRouterLink
          to="/games/$gameId"
          params={{ gameId: game.gameId }}
          tabIndex={-1}
          aria-hidden="true"
        >
          <DiaryCover src={game.coverUrl} />
        </DiaryCoverRouterLink>
      }
      badge={badgeOf(t, events)}
      name={<GameLink game={game}>{game.name}</GameLink>}
      hours={
        minutes > 0
          ? { value: formatDuration(t, minutes), source: sources.join(", ") || undefined }
          : undefined
      }
      card={card ? <DiarySetCard {...cardOf(t, language, date, card)} /> : undefined}
    >
      {lines.map((line, index) => (
        <DiaryEvent key={index}>{line}</DiaryEvent>
      ))}
      {shownIcons.length > 0 ? (
        <DiaryTrophies
          items={shownIcons}
          open={tips.open}
          onOpen={tips.set}
          more={rest > 0 ? t("diary.more", { count: rest }) : undefined}
        />
      ) : null}
    </DiaryTile>
  );
}

function ManyTile({ item }: { item: Of<"many"> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <DiaryTile
      cover={<DiaryCoverIcon kind="many" />}
      name={t(`diary.many_${item.status}`, { count: item.games.length })}
    >
      {open
        ? item.games.map((game) => (
            <DiaryEvent key={game.gameId}>
              <GameLink game={game}>{game.name}</GameLink>
            </DiaryEvent>
          ))
        : null}
      <DiaryEvent>
        <DiaryTextButton
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? t("diary.hideNames") : t("diary.showGames")}
        </DiaryTextButton>
      </DiaryEvent>
    </DiaryTile>
  );
}

/** A day of one game, on its page: lines of what happened, without covers. */
export function DayLines({ day, tips, onEditNote }: DayProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const lines: ReactNode[] = [];
  const icons: TrophyTip[] = [];
  const cards: SetEvent[] = [];
  const quotes: Of<"note">[] = [];

  day.items.forEach((item, index) => {
    const key = String(index);
    switch (item.kind) {
      case "played":
        lines.push(
          <DiaryLineItem
            key={key}
            word={t("diary.played")}
            detail={`· ${PROVIDERS[item.provider]}`}
            time={formatDuration(t, item.minutes)}
          />,
        );
        break;
      case "note":
        if (item.text) quotes.push(item);
        else {
          lines.push(
            <DiaryLineItem
              key={key}
              word={t("diary.note")}
              detail={
                <>
                  {item.platformName ? `· ${item.platformName} ` : null}·{" "}
                  <DiaryTextButton
                    onClick={(event) => {
                      onEditNote({ ...item, date: day.date }, event.currentTarget);
                    }}
                  >
                    {t("diary.edit")}
                  </DiaryTextButton>
                </>
              }
              time={item.minutes === null ? undefined : formatDuration(t, item.minutes)}
            />,
          );
        }
        break;
      case "playthroughStart":
        lines.push(
          <DiaryLineItem
            key={key}
            word={t("diary.badge_started")}
            detail={`· ${joinParts(
              t("diary.ordinalDetail", { nth: ordinal(t, item.number) }),
              item.platformName,
            )}`}
          />,
        );
        break;
      case "playthroughEnd":
        lines.push(
          <DiaryLineItem
            key={key}
            word={t(`diary.status_${item.result}`)}
            detail={`· ${playthroughLine(t, item, true)}`}
          />,
        );
        break;
      case "status":
        lines.push(
          <DiaryLineItem
            key={key}
            word={
              item.status === "playing" || item.status === "completed" || item.status === "dropped"
                ? t(`diary.status_${item.status}`)
                : t(`library.status.${item.status}`)
            }
          />,
        );
        break;
      case "added":
        lines.push(
          <DiaryLineItem
            key={key}
            word={t("diary.added", { status: t(`library.status.${item.status}`) })}
          />,
        );
        break;
      case "rated":
        lines.push(
          <DiaryLineItem
            key={key}
            word={t("diary.rated")}
            detail={
              <Stars
                value={item.rating}
                label={t("library.ratingValue", {
                  value: new Intl.NumberFormat(language).format(item.rating / 2),
                })}
              />
            }
          />,
        );
        break;
      case "achievements":
        lines.push(
          <DiaryLineItem
            key={key}
            word={achievementsLine(t, item)}
            detail={`· ${consoleName(item.platform)}`}
          />,
        );
        icons.push(
          ...tipsOf(t, language, day.date, `${item.game.gameId}:${item.platform}`, item.items),
        );
        break;
      case "platinum":
      case "complete":
        cards.push(item);
        break;
      case "imported":
      case "many":
        break;
    }
  });

  return (
    <>
      {lines.length > 0 ? <DiaryLines>{lines}</DiaryLines> : null}
      {cards.map((card, index) => (
        <DiarySetCard key={index} layout="row" {...cardOf(t, language, day.date, card)} />
      ))}
      {icons.length > 0 ? (
        <DiaryTrophies items={icons} open={tips.open} onOpen={tips.set} size={32} />
      ) : null}
      {quotes.map((note) => (
        <DiaryQuote
          key={note.id}
          text={note.text}
          moreLabel={t("diary.showAll")}
          meta={
            <>
              {joinParts(
                note.minutes === null ? null : formatDuration(t, note.minutes),
                note.platformName,
              )}
              {note.minutes === null && !note.platformName ? null : " · "}
              <DiaryTextButton
                onClick={(event) => {
                  onEditNote({ ...note, date: day.date }, event.currentTarget);
                }}
              >
                {t("diary.edit")}
              </DiaryTextButton>
            </>
          }
        />
      ))}
    </>
  );
}

/** One day of the feed with its date beside it, on the colour of a set earned whole. */
export function FeedDayBlock({
  day,
  variant,
  picked,
  children,
}: {
  day: FeedDay;
  variant: "tiles" | "lines";
  picked: boolean;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const full = fullOf(day);
  const tint = useCoverTint(full?.game.coverUrl ?? null);
  const { title, weekday } = formatDayParts(i18n.language, day.date);
  return (
    <DiaryDayBlock
      id={dayAnchor(day.date)}
      title={title}
      weekday={weekday}
      mark={
        full
          ? full.kind === "platinum"
            ? t("diary.markPlatinum")
            : t("diary.markComplete")
          : undefined
      }
      total={
        variant === "tiles" && day.minutes > 0
          ? { value: formatDuration(t, day.minutes), label: t("diary.playedThatDay") }
          : undefined
      }
      tint={full ? tint : undefined}
      picked={picked}
    >
      {children}
    </DiaryDayBlock>
  );
}

export const dayAnchor = (date: string) => `diary-${date}`;
