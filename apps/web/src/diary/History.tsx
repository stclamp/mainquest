import {
  DiaryAddButton,
  DiaryColumn,
  DiarySkeleton,
  FormMessage,
  HistorySection,
  MutedText,
  PlaythroughList,
  PlaythroughRow,
  TextButton,
} from "@mainquest/ui";
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { useDelayed } from "../shell/useDelayed.js";
import { Feed } from "./Feed.js";
import { capitalize, formatShortDay, ordinal } from "./format.js";
import { NoteDialog } from "./NoteDialog.js";
import type { Note } from "./NoteDialog.js";
import { PlaythroughDialog } from "./PlaythroughDialog.js";
import { playthroughsOptions } from "./queries.js";
import type { Playthrough } from "./queries.js";

const SKELETON_DELAY_MS = 200;
const DAY_MS = 86_400_000;

function datesOf(t: TFunction, language: string, p: Playthrough): string {
  const day = (value: string) => formatShortDay(language, value);
  if (p.startedOn !== null && p.finishedOn !== null) {
    return t("playthrough.range", { from: day(p.startedOn), to: day(p.finishedOn) });
  }
  if (p.startedOn !== null) return t("playthrough.since", { date: day(p.startedOn) });
  if (p.finishedOn !== null) return day(p.finishedOn);
  return t("playthrough.noDates");
}

function resultOf(t: TFunction, p: Playthrough): string {
  const label = t(`playthrough.result_${p.result}`);
  if (p.result === "playing" || p.startedOn === null || p.finishedOn === null) return label;
  const days = Math.round((Date.parse(p.finishedOn) - Date.parse(p.startedOn)) / DAY_MS) + 1;
  return t("playthrough.days", { result: label, count: days });
}

function Playthroughs({ gameId }: { gameId: string }) {
  const { t, i18n } = useTranslation();
  const { api } = useApi();
  const list = useQuery(playthroughsOptions(api, gameId));
  const showSkeleton = useDelayed(list.isPending, SKELETON_DELAY_MS);
  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [editing, setEditing] = useState<{ playthrough?: Playthrough } | null>(null);

  return (
    <HistorySection
      title={t("playthrough.title")}
      action={
        <DiaryAddButton
          ref={addButton}
          label={t("playthrough.add")}
          onClick={() => {
            opener.current = addButton.current;
            setEditing({});
          }}
        />
      }
    >
      {list.isPending ? (
        showSkeleton ? (
          <DiarySkeleton days={1} bare />
        ) : null
      ) : list.isError ? (
        <div role="alert">
          <FormMessage>{t("playthrough.loadFailed")}</FormMessage>
          <TextButton
            onClick={() => {
              void list.refetch();
            }}
          >
            {t("error.retry")}
          </TextButton>
        </div>
      ) : list.data.length === 0 ? (
        <MutedText>{t("playthrough.none")}</MutedText>
      ) : (
        <PlaythroughList>
          {list.data.map((p) => (
            <PlaythroughRow
              key={p.id}
              number={capitalize(ordinal(t, p.number))}
              platform={p.platformName ?? t("diary.noPlatform")}
              dates={datesOf(t, i18n.language, p)}
              result={resultOf(t, p)}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setEditing({ playthrough: p });
              }}
            />
          ))}
        </PlaythroughList>
      )}
      <PlaythroughDialog
        gameId={gameId}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        returnFocus={opener}
        playthrough={editing?.playthrough}
      />
    </HistorySection>
  );
}

function Chronicle({
  gameId,
  name,
  coverUrl,
}: {
  gameId: string;
  name: string;
  coverUrl: string | null;
}) {
  const { t } = useTranslation();
  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [writing, setWriting] = useState<{ note?: Note } | null>(null);

  return (
    <HistorySection
      title={t("history.chronicle")}
      action={
        <DiaryAddButton
          ref={addButton}
          label={t("diary.add")}
          onClick={() => {
            opener.current = addButton.current;
            setWriting({});
          }}
        />
      }
    >
      <DiaryColumn>
        <Feed
          gameId={gameId}
          onEditNote={(note, button) => {
            opener.current = button;
            setWriting({ note });
          }}
          empty={<MutedText>{t("history.empty")}</MutedText>}
        />
      </DiaryColumn>
      <NoteDialog
        open={writing !== null}
        onOpenChange={(open) => {
          if (!open) setWriting(null);
        }}
        returnFocus={opener}
        game={{ gameId, name, coverUrl }}
        note={writing?.note}
      />
    </HistorySection>
  );
}

/** A game's playthroughs and everything that happened with it, on its page. */
export function History(props: { gameId: string; name: string; coverUrl: string | null }) {
  return (
    <>
      <Playthroughs gameId={props.gameId} />
      <Chronicle {...props} />
    </>
  );
}
