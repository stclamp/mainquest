import {
  DiaryAchievements,
  DiaryDay,
  DiaryGames,
  DiaryLink,
  DiaryMore,
  DiaryRow,
  DiarySkeleton,
  DiaryText,
  FormMessage,
  Stars,
  TextButton,
} from "@mainquest/ui";
import type { DiaryIcon } from "@mainquest/ui";
import { trophySetPlatforms } from "@mainquest/domain";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { TextRouterLink } from "../shell/links.js";
import { useDelayed } from "../shell/useDelayed.js";
import { useLoadAhead } from "../shell/useLoadAhead.js";
import { capitalize, formatDiaryDay, formatDuration, ordinal } from "./format.js";
import { feedOptions } from "./queries.js";
import type { FeedItem } from "./queries.js";
import type { Note } from "./NoteDialog.js";

const SKELETON_DELAY_MS = 200;
const PROVIDERS = { steam: "Steam", psn: "PlayStation" } as const;
/** PlayStation names a set's console briefly; the diary writes it out. */
const CONSOLES: Record<string, string> = {
  PS5: "PlayStation 5",
  PS4: "PlayStation 4",
  PS3: "PlayStation 3",
  PSVITA: "PlayStation Vita",
  PSPC: "PC",
};
const consoleName = (platform: string) =>
  trophySetPlatforms(platform)
    .map((name) => CONSOLES[name] ?? name)
    .join(", ");

/**
 * Stays the same when the feed reloads and lines above move, so that the trophies a person
 * opened stay open, and only those.
 */
function keyOf(date: string, item: FeedItem, index: number): string {
  if (item.kind === "achievements") {
    return `${date}:${item.game.gameId}:${item.provider}:${item.platform}`;
  }
  if (item.kind === "note") return `note:${item.id}`;
  if (item.kind === "many") return `${date}:many:${item.status}`;
  return `${date}:${item.kind}:${"game" in item ? item.game.gameId : ""}:${String(index)}`;
}

interface FeedProps {
  /** One game's feed, on its page: rows then name neither the game nor show its cover. */
  gameId?: string | undefined;
  onEditNote: (note: Note, opener: HTMLElement) => void;
  /** What an empty feed says, which differs between the diary and a game's page. */
  empty: ReactNode;
}

export function Feed({ gameId, onEditNote, empty }: FeedProps) {
  const { t, i18n } = useTranslation();
  const { api } = useApi();
  const language = i18n.language === "ru" ? "ru" : "en";
  const feed = useInfiniteQuery(feedOptions(api, gameId, language));
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const showSkeleton = useDelayed(feed.isPending, SKELETON_DELAY_MS);
  const marker = useLoadAhead(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage && !feed.isFetchNextPageError) {
      void feed.fetchNextPage();
    }
  });

  if (feed.isPending) return showSkeleton ? <DiarySkeleton bare={gameId !== undefined} /> : null;
  // A failed next page keeps what was loaded: only nothing to show is an error.
  if (feed.data === undefined) {
    return (
      <div role="alert">
        <FormMessage>{t("diary.loadFailed")}</FormMessage>
        <TextButton
          onClick={() => {
            void feed.refetch();
          }}
        >
          {t("error.retry")}
        </TextButton>
      </div>
    );
  }
  const days = feed.data.pages.flatMap((page) => page.days);
  if (days.length === 0) return <>{empty}</>;

  const toggle = (key: string) => {
    setOpen((before) => {
      const next = new Set(before);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <>
      {days.map((day) => (
        <DiaryDay
          key={day.date}
          title={formatDiaryDay(language, day.date)}
          total={day.minutes > 0 ? formatDuration(t, day.minutes) : null}
        >
          {day.items.map((item, index) => {
            const key = keyOf(day.date, item, index);
            return (
              <Row
                key={key}
                item={item}
                date={day.date}
                onGamePage={gameId !== undefined}
                open={open.has(key)}
                onToggle={() => {
                  toggle(key);
                }}
                onEditNote={onEditNote}
              />
            );
          })}
        </DiaryDay>
      ))}
      <DiaryMore ref={marker}>
        {feed.isFetchingNextPage ? <DiarySkeleton days={1} bare={gameId !== undefined} /> : null}
        {feed.isFetchNextPageError ? (
          <>
            <FormMessage>{t("diary.moreFailed")}</FormMessage>
            <TextButton
              onClick={() => {
                void feed.fetchNextPage();
              }}
            >
              {t("error.retry")}
            </TextButton>
          </>
        ) : null}
      </DiaryMore>
    </>
  );
}

function iconsOf(
  t: TFunction,
  language: string,
  items: Extract<FeedItem, { kind: "achievements" }>["items"],
): DiaryIcon[] {
  const percent = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  return items.map((item) => ({
    name: item.name,
    iconUrl: item.iconUrl,
    meta: [
      ...(item.type ? [t(`diary.type_${item.type as "bronze"}`, { defaultValue: "" })] : []),
      ...(item.earnedRate === null
        ? []
        : [t("diary.rate", { rate: percent.format(item.earnedRate) })]),
    ]
      .filter(Boolean)
      .join(" · "),
  }));
}

interface RowProps {
  item: FeedItem;
  date: string;
  onGamePage: boolean;
  open: boolean;
  onToggle: () => void;
  onEditNote: (note: Note, opener: HTMLElement) => void;
}

function Row({ item, date, onGamePage, open, onToggle, onEditNote }: RowProps) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const game = "game" in item ? item.game : null;
  const cover = onGamePage
    ? undefined
    : game
      ? { src: game.coverUrl }
      : item.kind === "many"
        ? ("many" as const)
        : ("import" as const);
  const name =
    onGamePage || !game ? undefined : (
      <Link to="/games/$gameId" params={{ gameId: game.gameId }}>
        {game.name}
      </Link>
    );
  const row = (what: ReactNode, detail?: ReactNode, time?: string, children?: ReactNode) => (
    <DiaryRow
      cover={cover}
      game={name}
      what={what}
      detail={detail}
      time={time}
      detailFirst={item.kind === "achievements" || item.kind === "platinum"}
    >
      {children}
    </DiaryRow>
  );
  const join = (...parts: (string | null | undefined)[]) =>
    parts.filter((part): part is string => Boolean(part)).join(" · ");

  switch (item.kind) {
    case "note":
      return row(
        t("diary.note"),
        <>
          {item.platformName ? `${item.platformName} · ` : null}
          <DiaryLink
            onClick={(event) => {
              onEditNote({ ...item, date }, event.currentTarget);
            }}
          >
            {t("diary.edit")}
          </DiaryLink>
        </>,
        item.minutes === null ? undefined : formatDuration(t, item.minutes),
        item.text ? <DiaryText moreLabel={t("diary.showAll")}>{item.text}</DiaryText> : null,
      );
    case "playthroughStart":
      return row(t("diary.started", { nth: ordinal(t, item.number) }), item.platformName);
    case "playthroughEnd": {
      const nth = capitalize(ordinal(t, item.number));
      return row(
        t(`diary.status_${item.result}`),
        join(
          item.days === null
            ? t("diary.ordinalDetail", { nth })
            : t("diary.inDays", { nth, count: item.days }),
          item.platformName,
        ),
      );
    }
    case "added":
      return row(t("diary.added", { status: t(`library.status.${item.status}`) }));
    case "status":
      return row(
        item.status === "playing" || item.status === "completed" || item.status === "dropped"
          ? t(`diary.status_${item.status}`)
          : t(`library.status.${item.status}`),
      );
    case "rated":
      return row(
        <>
          {t("diary.rated")}{" "}
          <Stars
            value={item.rating}
            label={t("library.ratingValue", { value: number.format(item.rating / 2) })}
          />
        </>,
      );
    case "imported":
      return row(
        t(`diary.imported_${item.provider}`, { count: item.count }),
        <TextRouterLink to="/" search={{ status: "unsorted" }}>
          {t("diary.sortThem")}
        </TextRouterLink>,
      );
    case "many":
      return row(
        t(`diary.many_${item.status}`, { count: item.games.length }),
        undefined,
        undefined,
        <>
          {open ? (
            <DiaryGames>
              {item.games.map((g) => (
                <li key={g.gameId}>
                  <Link to="/games/$gameId" params={{ gameId: g.gameId }}>
                    {g.name}
                  </Link>
                </li>
              ))}
            </DiaryGames>
          ) : null}
          <DiaryLink aria-expanded={open} onClick={onToggle}>
            {open ? t("diary.hideNames") : t("diary.showGames")}
          </DiaryLink>
        </>,
      );
    case "played":
      return row(t("diary.played"), PROVIDERS[item.provider], formatDuration(t, item.minutes));
    case "platinum":
      return row(
        t("diary.platinum", { name: item.item.name }),
        consoleName(item.platform),
        undefined,
        <DiaryAchievements
          items={iconsOf(t, i18n.language, [item.item])}
          open={false}
          more={(count) => t("diary.more", { count })}
        />,
      );
    case "achievements": {
      const psn = item.provider === "psn";
      const [only] = item.items;
      const what =
        item.items.length === 1 && only
          ? t(psn ? "diary.trophy" : "diary.achievement", { name: only.name })
          : t(psn ? "diary.trophies" : "diary.achievements", { count: item.items.length });
      return row(
        what,
        psn ? consoleName(item.platform) : PROVIDERS.steam,
        undefined,
        <>
          <DiaryAchievements
            items={iconsOf(t, i18n.language, item.items)}
            open={open && item.items.length > 1}
            more={(count) => t("diary.more", { count })}
          />
          {item.items.length > 1 ? (
            <DiaryLink aria-expanded={open} onClick={onToggle}>
              {open ? t("diary.hideNames") : t("diary.showNames")}
            </DiaryLink>
          ) : null}
        </>,
      );
    }
  }
}
