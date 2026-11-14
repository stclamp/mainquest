import { DiaryFeedSkeleton, DiaryMore, FormMessage, TextButton } from "@mainquest/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { useDelayed } from "../shell/useDelayed.js";
import { useLoadAhead } from "../shell/useLoadAhead.js";
import { dayAnchor, DayLines, DayTiles, FeedDayBlock, useTips } from "./DayView.js";
import { feedOptions } from "./queries.js";
import type { Note } from "./NoteDialog.js";
import { Strip } from "./Strip.js";

const SKELETON_DELAY_MS = 200;

interface FeedProps {
  /** One game's feed, on its page: days of lines, without covers or the game's name. */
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
  const tips = useTips();
  const showSkeleton = useDelayed(feed.isPending, SKELETON_DELAY_MS);
  // A day picked on the strip, and whether the feed has been brought to it yet.
  const [picked, setPicked] = useState<{ date: string; reached: boolean } | null>(null);
  const marker = useLoadAhead(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage && !feed.isFetchNextPageError) {
      void feed.fetchNextPage();
    }
  });
  const days = feed.data?.pages.flatMap((page) => page.days) ?? [];
  const oldest = days.at(-1)?.date;

  useEffect(() => {
    if (!picked || picked.reached) return;
    const day = document.getElementById(dayAnchor(picked.date));
    if (day) {
      day.scrollIntoView({ block: "start" });
      day.focus({ preventScroll: true });
      setPicked({ ...picked, reached: true });
      return;
    }
    // A day further back than what is loaded: load on until it is, or there is no more.
    if (oldest !== undefined && oldest < picked.date) return;
    if (feed.hasNextPage && !feed.isFetchingNextPage && !feed.isFetchNextPageError) {
      void feed.fetchNextPage();
    }
  }, [picked, oldest, feed]);

  if (feed.isPending) {
    return showSkeleton ? <DiaryFeedSkeleton bare={gameId !== undefined} /> : null;
  }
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
  if (days.length === 0) return <>{empty}</>;

  const variant = gameId === undefined ? "tiles" : "lines";
  return (
    <>
      <Strip
        gameId={gameId}
        picked={picked?.date ?? null}
        onPick={(date) => {
          setPicked({ date, reached: false });
        }}
      />
      {days.map((day) => (
        <FeedDayBlock key={day.date} day={day} variant={variant} picked={picked?.date === day.date}>
          {variant === "tiles" ? (
            <DayTiles day={day} tips={tips} onEditNote={onEditNote} />
          ) : (
            <DayLines day={day} tips={tips} onEditNote={onEditNote} />
          )}
        </FeedDayBlock>
      ))}
      <DiaryMore ref={marker}>
        {feed.isFetchingNextPage ? (
          <DiaryFeedSkeleton days={1} bare={gameId !== undefined} />
        ) : null}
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
