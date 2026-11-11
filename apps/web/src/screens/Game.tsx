import { NOTE_MAX_LENGTH } from "@mainquest/contracts";
import type { LibraryEntry } from "@mainquest/contracts";
import type { EntryState } from "@mainquest/domain";
import { groupPlatforms } from "@mainquest/domain";
import type { PlatformSource } from "@mainquest/domain";
import {
  CoverImage,
  GameActions,
  GameBody,
  GameColumn,
  GameFacts,
  GameFoot,
  GameHead,
  GameName,
  GamePlaytime,
  GameSkeleton,
  GameStatusButton,
  GameTint,
  Hero,
  LongText,
  MutedText,
  NoteField,
  PlatformIcon,
  PlatformWord,
  RatingInput,
  TextButton,
  TextLink,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { achievementsAnchor, setAnchor, Trophies } from "../achievements/Trophies.js";
import { useApi } from "../auth/session.js";
import { formatDay, formatPlaytime } from "../connections/format.js";
import { useReportSaveFailed } from "../library/SaveNotice.js";
import { entryOptions, gameOptions } from "../library/queries.js";
import { QuickStatus } from "../library/QuickStatus.js";
import { RemoveDialog } from "../library/RemoveDialog.js";
import { useCoverTint } from "../library/useCoverTint.js";
import { useEntryChange } from "../library/useEntryChange.js";
import { useNote } from "../library/useNote.js";
import { NotFound } from "./NotFound.js";
import { useTitle } from "./useTitle.js";

const NOTE_COUNTER_FROM = 9000;
/** Long enough for the window to have put focus back wherever it can. */
const CLOSE_SETTLE_MS = 50;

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
      placeholder={t("game.notePlaceholder")}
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
  igdbUrl: string;
  imported: boolean;
}

function Remove({ gameId, name, entry, igdbUrl, imported }: RemoveProps) {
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
  const wasRemoved = useRef(false);

  // The button that opened the window went with the game, so nothing is left to return to.
  useEffect(() => {
    if (isAsking || !wasRemoved.current) return;
    wasRemoved.current = false;
    const timer = setTimeout(() => {
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
      }
    }, CLOSE_SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isAsking]);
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
      <GameFoot>
        <TextLink href={igdbUrl} target="_blank" rel="noreferrer">
          {t("game.source")}
        </TextLink>
        {entry ? (
          <TextButton
            ref={button}
            onClick={() => {
              setFailed(false);
              setIsAsking(true);
            }}
          >
            {t("game.removeFromMine")}
          </TextButton>
        ) : null}
      </GameFoot>
      <RemoveDialog
        name={name}
        imported={imported}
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
              wasRemoved.current = true;
              setIsAsking(false);
            },
          });
        }}
      />
    </>
  );
}

function Platforms({ platforms }: { platforms: PlatformSource[] }) {
  const { families, hasSwitch, switchNames, words, moreWords } = groupPlatforms(platforms);

  return (
    <>
      {families.map(({ family, names }) => (
        <PlatformIcon key={family} mark={family} label={names.join(", ")} />
      ))}
      {hasSwitch ? <PlatformWord title={switchNames.join(", ")}>Switch</PlatformWord> : null}
      {words.map((word) => (
        <PlatformWord key={word}>{word}</PlatformWord>
      ))}
      {moreWords.length > 0 ? (
        <PlatformWord title={moreWords.join(", ")}>+{moreWords.length}</PlatformWord>
      ) : null}
    </>
  );
}

function Rating({ gameId, entry }: { gameId: string; entry: EntryState | null }) {
  const { t, i18n } = useTranslation();
  const reportSaveFailed = useReportSaveFailed();
  const number = new Intl.NumberFormat(i18n.language);
  const change = useEntryChange({ gameId, entry, onFailed: reportSaveFailed });

  return (
    <RatingInput
      onPicture
      label={t("library.ratingGroup")}
      value={entry?.rating ?? null}
      onChange={(rating) => {
        change.mutate({ rating });
      }}
      valueLabel={(value) => t("library.ratingValue", { value: number.format(value / 2) })}
      clearLabel={t("library.clearRating")}
    />
  );
}

type Entry = NonNullable<LibraryEntry>;

const ON_SOURCE = { steam: "hours.onSteam", psn: "hours.onPsn" } as const;

function Playtime({ playtime, trophies }: Pick<Entry, "playtime" | "trophies">) {
  const { t, i18n } = useTranslation();
  const minutes = playtime?.minutes ?? 0;
  const played = (playtime?.bySource ?? []).filter((source) => source.minutes > 0);
  const [only] = played;
  const total = formatPlaytime(t, minutes);
  // One service names itself in the line; with two the total comes first and the shares below.
  const hours =
    minutes === 0
      ? null
      : played.length === 1 && only
        ? t(ON_SOURCE[only.provider], { hours: total })
        : total;
  const sources =
    played.length > 1
      ? played
          .map(({ provider, minutes: share }) =>
            t("hours.source", { context: provider, hours: formatPlaytime(t, share) }),
          )
          .join(" · ")
      : null;
  const number = new Intl.NumberFormat(i18n.language);
  const psn = trophies.filter(({ provider }) => provider === "psn");
  const steam = trophies.filter(({ provider }) => provider === "steam");
  // Sets of one name differ by platform (PS4 and PS5); a collection's sets by their names.
  const sameName = new Set(psn.map(({ name }) => name)).size === 1;
  const trophyLines = psn.map((set) => {
    const values = {
      earned: number.format(set.earned),
      total: number.format(set.total),
      progress: set.progress,
      set: sameName ? set.platform.replaceAll(",", ", ") : set.name,
    };
    const many = psn.length > 1;
    const text = t(many ? "trophies.lineOf" : "trophies.line", values);
    const label = t(many ? "trophies.spokenOf" : "trophies.spoken", values);
    const platinum = t("trophies.platinum");
    const href = `#${achievementsAnchor("psn")}`;
    return set.platinum
      ? { text: `${text} · ${platinum}`, label: `${label}, ${platinum}`, href }
      : { text, label, href };
  });
  // Two Steam apps bound to one game tell themselves apart by their Steam names, and each line
  // leads to its own part of the list.
  const achievementLines = steam.map((set) => {
    const values = {
      earned: number.format(set.earned),
      total: number.format(set.total),
      progress: set.progress,
      set: set.name,
    };
    const many = steam.length > 1;
    return {
      text: t(many ? "achievements.summaryOf" : "achievements.summary", values),
      label: t(many ? "achievements.summarySpokenOf" : "achievements.summarySpoken", values),
      href: `#${many ? setAnchor("steam", set.setId) : achievementsAnchor("steam")}`,
    };
  });
  return (
    <GamePlaytime
      hours={hours}
      sources={sources}
      trophies={[...trophyLines, ...achievementLines]}
      history={
        minutes === 0 || !playtime?.since
          ? null
          : t("hours.history", { date: formatDay(i18n.language, playtime.since) })
      }
    />
  );
}

function GameView({ gameId }: { gameId: string }) {
  const { t } = useTranslation();
  const { api } = useApi();
  const game = useQuery(gameOptions(api, gameId));
  const entry = useQuery(entryOptions(api, gameId));
  const tint = useCoverTint(game.data?.coverUrl ?? null);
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

  const { name, releaseYear, genres, platforms, summary, igdbUrl, coverUrl } = game.data;
  const { backgroundUrl, logoUrl } = game.data;
  const facts = [
    ...(releaseYear === null ? [] : [String(releaseYear)]),
    ...genres.map((slug) => t(`genres.${slug}`, { defaultValue: slug })),
  ];

  return (
    <>
      <GameTint color={tint} />
      <Hero src={backgroundUrl} tint={tint} size="page">
        <GameHead cover={<CoverImage src={coverUrl} name={name} />}>
          <GameName name={name} logoUrl={logoUrl} />
          <GameFacts>
            {facts.length > 0 ? <span>{facts.join(" · ")}</span> : null}
            <Platforms platforms={platforms} />
          </GameFacts>
          <GameActions>
            <QuickStatus
              gameId={gameId}
              name={name}
              entry={entry.data}
              statusOnly
              trigger={
                <GameStatusButton isNew={entry.data === null}>
                  {entry.data ? t(`library.status.${entry.data.status}`) : t("game.addToMine")}
                </GameStatusButton>
              }
            />
            <Rating gameId={gameId} entry={entry.data} />
          </GameActions>
        </GameHead>
      </Hero>
      <GameBody>
        <GameColumn>
          {summary ? <LongText moreLabel={t("game.showAll")}>{summary}</LongText> : null}
          {entry.data ? <Note gameId={gameId} stored={entry.data.note} /> : null}
        </GameColumn>
        <GameColumn>
          {entry.data &&
          ((entry.data.playtime?.minutes ?? 0) > 0 || entry.data.trophies.length > 0) ? (
            <Playtime playtime={entry.data.playtime} trophies={entry.data.trophies} />
          ) : null}
          <Remove
            gameId={gameId}
            name={name}
            entry={entry.data}
            igdbUrl={igdbUrl}
            imported={Boolean(entry.data?.playtime)}
          />
        </GameColumn>
      </GameBody>
      {(["psn", "steam"] as const)
        .filter((provider) => entry.data?.trophies.some((set) => set.provider === provider))
        .map((provider) => (
          // Below both columns: on a phone they stack, and a long list must not push the hours
          // and the remove link down past hundreds of rows.
          <GameBody key={provider}>
            <GameColumn>
              <Trophies gameId={gameId} provider={provider} />
            </GameColumn>
          </GameBody>
        ))}
    </>
  );
}

export function Game() {
  const { gameId } = useParams({ from: "/games/$gameId" });

  // Moving from one game to another through search must not carry a note across.
  return <GameView key={gameId} gameId={gameId} />;
}
