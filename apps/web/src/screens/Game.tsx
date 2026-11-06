import { NOTE_MAX_LENGTH } from "@mainquest/contracts";
import type { EntryState } from "@mainquest/domain";
import {
  CoverImage,
  GameBanner,
  GameBody,
  GameColumn,
  GameFoot,
  GameHead,
  GameLine,
  GameSkeleton,
  GameStatusButton,
  GameTitle,
  LongText,
  MutedText,
  NoteField,
  Stars,
  TextButton,
  TextLink,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { useReportSaveFailed } from "../library/SaveNotice.js";
import { entryOptions, gameOptions } from "../library/queries.js";
import { QuickStatus } from "../library/QuickStatus.js";
import { RemoveDialog } from "../library/RemoveDialog.js";
import { useEntryChange } from "../library/useEntryChange.js";
import { useNote } from "../library/useNote.js";
import { NotFound } from "./NotFound.js";
import { useTitle } from "./useTitle.js";

const NOTE_COUNTER_FROM = 9000;

function Note({ gameId, stored }: { gameId: string; stored: string }) {
  const { t, i18n } = useTranslation();
  const note = useNote(gameId, stored);
  const message = useRef<HTMLDivElement>(null);
  const stateBefore = useRef(note.state);

  // The button goes once the note is saved, and focus must not go with it. Not into the
  // field itself, which on a phone would open the keyboard nobody asked for.
  useEffect(() => {
    if (
      stateBefore.current === "failed" &&
      note.state === "saved" &&
      document.activeElement === document.body
    ) {
      message.current?.focus({ preventScroll: true });
    }
    stateBefore.current = note.state;
  }, [note.state]);
  const number = new Intl.NumberFormat(i18n.language);

  return (
    <NoteField
      messageRef={message}
      label={t("game.note")}
      value={note.text}
      invalid={note.isTooLong}
      onChange={({ target }) => {
        note.change(target.value);
      }}
      onBlur={note.saveNow}
      message={
        <>
          {note.isTooLong ? t("game.noteTooLong") : null}
          {note.state === "saved" ? t("game.saved") : null}
          {note.state === "failed" ? (
            <>
              {t("game.notSaved")}{" "}
              <TextButton onClick={note.saveNow}>{t("error.retry")}</TextButton>
            </>
          ) : null}
        </>
      }
      counter={
        note.text.length >= NOTE_COUNTER_FROM
          ? t("game.noteLength", {
              length: number.format(note.text.length),
              max: number.format(NOTE_MAX_LENGTH),
            })
          : null
      }
    />
  );
}

interface RemoveProps {
  gameId: string;
  name: string;
  entry: EntryState | null;
}

function Remove({ gameId, name, entry }: RemoveProps) {
  const { t } = useTranslation();
  const [isAsking, setIsAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const reportSaveFailed = useReportSaveFailed();
  // The answer can arrive after someone has left, and a refusal must not pass in silence.
  const isOnScreen = useRef(false);
  useEffect(() => {
    isOnScreen.current = true;
    return () => {
      isOnScreen.current = false;
    };
  }, []);
  // Follows the button, which goes while the removal is on its way and may come back as a new one.
  const button = useRef<HTMLButtonElement>(null);
  const change = useEntryChange({
    gameId,
    entry,
    onFailed: () => {
      if (isOnScreen.current) setFailed(true);
      else reportSaveFailed();
    },
  });

  return (
    <>
      {entry ? (
        <GameFoot>
          <TextButton
            ref={button}
            onClick={() => {
              setFailed(false);
              setIsAsking(true);
            }}
          >
            {t("game.removeFromMine")}
          </TextButton>
        </GameFoot>
      ) : null}
      <RemoveDialog
        name={name}
        open={isAsking}
        busy={change.isPending}
        failed={failed}
        // The answer decides what the window shows next, so it stays open until then.
        onOpenChange={(open) => {
          if (!change.isPending) setIsAsking(open);
        }}
        returnFocus={button}
        onConfirm={() => {
          setFailed(false);
          change.mutate(null, {
            onSuccess: () => {
              setIsAsking(false);
              // The button that opened the window has gone with the game.
              requestAnimationFrame(() => {
                if (document.activeElement === document.body) {
                  document.querySelector<HTMLElement>("main")?.focus();
                }
              });
            },
          });
        }}
      />
    </>
  );
}

function GameView({ gameId }: { gameId: string }) {
  const { t, i18n } = useTranslation();
  const { api } = useApi();
  const game = useQuery(gameOptions(api, gameId));
  const entry = useQuery(entryOptions(api, gameId));
  useTitle(game.data?.name);

  if (game.error instanceof ORPCError && game.error.code === "GAME_NOT_FOUND") return <NotFound />;

  // A failed refresh leaves the page as it was: only nothing to show is an error.
  if (game.data === undefined || entry.data === undefined) {
    if (game.isPending || entry.isPending) return <GameSkeleton />;

    return (
      <div role="alert">
        <MutedText>{t("error.title")}</MutedText>
        <TextButton
          onClick={() => {
            // This button is about to go, and focus must not fall out of the page with it.
            document.querySelector<HTMLElement>("main")?.focus();
            void game.refetch();
            void entry.refetch();
          }}
        >
          {t("error.retry")}
        </TextButton>
      </div>
    );
  }

  const { name, releaseYear, genres, platforms, summary, igdbUrl, coverUrl, backgroundUrl } =
    game.data;
  const facts = [
    ...(releaseYear === null ? [] : [String(releaseYear)]),
    ...genres.map((slug) => t(`genres.${slug}`, { defaultValue: slug })),
  ];
  const rating = entry.data?.rating ?? null;
  const number = new Intl.NumberFormat(i18n.language);

  return (
    <>
      {backgroundUrl === null ? null : <GameBanner src={backgroundUrl} />}
      <GameHead cover={<CoverImage src={coverUrl} name={name} />}>
        <GameTitle>{name}</GameTitle>
        {facts.length > 0 ? <GameLine>{facts.join(" · ")}</GameLine> : null}
        {platforms.length > 0 ? (
          <GameLine>{platforms.map((platform) => platform.name).join(", ")}</GameLine>
        ) : null}
        <QuickStatus
          gameId={gameId}
          name={name}
          entry={entry.data}
          trigger={
            <GameStatusButton isNew={entry.data === null}>
              {entry.data ? t(`library.status.${entry.data.status}`) : t("game.addToMine")}
              {rating === null ? null : (
                <Stars
                  value={rating}
                  label={t("library.ratingValue", { value: number.format(rating / 2) })}
                />
              )}
            </GameStatusButton>
          }
        />
      </GameHead>
      <GameBody>
        <GameColumn>
          {summary ? <LongText moreLabel={t("game.showAll")}>{summary}</LongText> : null}
          <TextLink href={igdbUrl} target="_blank" rel="noreferrer">
            {t("game.source")}
          </TextLink>
        </GameColumn>
        {entry.data ? (
          <GameColumn>
            <Note gameId={gameId} stored={entry.data.note} />
          </GameColumn>
        ) : null}
      </GameBody>
      <Remove gameId={gameId} name={name} entry={entry.data} />
    </>
  );
}

export function Game() {
  const { gameId } = useParams({ from: "/games/$gameId" });

  // Moving from one game to another through search must not carry a note across.
  return <GameView key={gameId} gameId={gameId} />;
}
