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
  GameHours,
  GameLatest,
  GameLatestSkeleton,
  GameName,
  GameProgress,
  GameProgressColumn,
  GameProgressSet,
  GameProgressSets,
  GameServices,
  GameSkeleton,
  GameStatusButton,
  GameTint,
  Hero,
  LongText,
  MutedText,
  NoteField,
  PlatformIcon,
  PlatformWord,
  ProgressBar,
  RatingInput,
  Tabs,
  TextButton,
  TextLink,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ACHIEVEMENTS_ANCHOR,
  Achievements,
  anchorOf,
  keyOf,
  labelOf,
  latestOf,
  ordered,
  titleKey,
  useAchievements,
  useFormats,
} from "../achievements/Achievements.js";
import type { AchievementRequest } from "../achievements/Achievements.js";
import { useApi } from "../auth/session.js";
import { formatDay, formatPlaytime, serviceName } from "../connections/format.js";
import { useReportSaveFailed } from "../library/SaveNotice.js";
import { entryOptions, gameOptions } from "../library/queries.js";
import { QuickStatus } from "../library/QuickStatus.js";
import { RemoveDialog } from "../library/RemoveDialog.js";
import { useCoverTint } from "../library/useCoverTint.js";
import { useEntryChange } from "../library/useEntryChange.js";
import { useNote } from "../library/useNote.js";
import { History } from "../diary/History.js";
import type { GameTab } from "../router.js";
import { TabRouterLink } from "../shell/links.js";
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

const ON_SOURCE = {
  steam: "progress.onSteam",
  psn: "progress.onPsn",
  xbox: "progress.onXbox",
  epic: "progress.onEpic",
} as const;

/** Asked only for a game that has trophies or achievements: the list is the only source. */
type OnPick = (key: string, itemId: string | null, event: MouseEvent<HTMLAnchorElement>) => void;

function Latest({ gameId, onPick }: { gameId: string; onPick: OnPick }) {
  const { t } = useTranslation();
  const formats = useFormats();
  const list = useAchievements(gameId);
  const loaded = list.data?.sets ?? [];
  const latest = latestOf(loaded);
  if (!list.isPending && latest === null) return null;

  return (
    <GameProgressColumn title={t("progress.latest")} size="latest">
      {latest === null ? (
        <GameLatestSkeleton />
      ) : (
        <GameLatest
          href={`#${anchorOf(latest.set.provider)}`}
          iconUrl={latest.item.iconUrl}
          name={latest.item.name}
          when={t("progress.when", {
            date: formats.fullDay(new Date(latest.item.earnedAt ?? "")),
            set: labelOf(latest.set, loaded),
          })}
          onClick={(event) => {
            onPick(keyOf(latest.set.provider, latest.set.id), latest.item.id, event);
          }}
        />
      )}
    </GameProgressColumn>
  );
}

/**
 * Hours, each set's progress and the latest unlock, between the picture and the description.
 * A PS3 game has trophies and no hours; a game added by hand has neither, and no strip.
 */
function Progress({
  gameId,
  playtime,
  trophies,
  onPick,
}: Pick<Entry, "playtime" | "trophies"> & {
  gameId: string;
  onPick: OnPick;
}) {
  const { t, i18n } = useTranslation();
  const minutes = playtime?.minutes ?? 0;
  if (minutes === 0 && trophies.length === 0) return null;

  const number = new Intl.NumberFormat(i18n.language);
  const played = (playtime?.bySource ?? []).filter((source) => source.minutes > 0);
  const [only] = played;
  const lines = [
    ...(played.length === 1 && only ? [t(ON_SOURCE[only.provider])] : []),
    ...(played.length > 1
      ? [
          played
            .map(({ provider, minutes: share }) =>
              t("hours.source", { context: provider, hours: formatPlaytime(t, share) }),
            )
            .join(" · "),
        ]
      : []),
    ...(playtime?.since
      ? [t("hours.history", { date: formatDay(i18n.language, playtime.since) })]
      : []),
    ...(playtime?.fromDiary ? [t("hours.fromDiary")] : []),
  ];

  // Said in full words: "52 h" may be read out as a letter. The column's title says "Played".
  const spokenTime = (value: number) =>
    value < 60
      ? t("progress.minutesLong", { count: value })
      : t("progress.hoursLong", { count: Math.floor(value / 60) });
  const spokenHours = [
    spokenTime(minutes),
    ...(played.length > 1
      ? [
          played
            .map(({ provider, minutes: share }) =>
              t("progress.shareSpoken", { context: provider, hours: spokenTime(share) }),
            )
            .join(", "),
        ]
      : []),
  ].join(": ");

  const sets = ordered(trophies);
  const setsTitle = t("achievements.title", {
    context: titleKey(sets.map(({ provider }) => provider)),
  });
  return (
    <GameProgress label={t("progress.label")}>
      {minutes > 0 ? (
        <GameProgressColumn title={t("progress.played")} size="hours">
          <GameHours
            hours={formatPlaytime(t, minutes)}
            spoken={spokenHours}
            lines={lines}
            shares={played.length > 1}
          />
        </GameProgressColumn>
      ) : null}
      {sets.length > 0 ? (
        <GameProgressColumn title={setsTitle} size="sets">
          <GameProgressSets>
            {sets.map((set) => {
              const name = labelOf(set, sets);
              const values = {
                earned: number.format(set.earned),
                total: number.format(set.total),
                progress: number.format(set.progress),
              };
              const platinum = set.platinum ? ` · ${t("trophies.platinum")}` : "";
              return (
                <GameProgressSet
                  key={keyOf(set.provider, set.setId)}
                  href={`#${anchorOf(set.provider)}`}
                  name={name}
                  count={t("progress.count", values) + platinum}
                  label={
                    t("progress.spoken", { ...values, set: name, count: set.progress }) + platinum
                  }
                  bar={<ProgressBar value={set.progress} />}
                  onClick={(event) => {
                    onPick(keyOf(set.provider, set.setId), null, event);
                  }}
                />
              );
            })}
          </GameProgressSets>
        </GameProgressColumn>
      ) : null}
      {sets.length > 0 ? <Latest gameId={gameId} onPick={onPick} /> : null}
    </GameProgress>
  );
}

/** Old links to the trophies on the page, from before it had tabs, still lead to them. */
const ACHIEVEMENT_HASHES = new Set([ACHIEVEMENTS_ANCHOR, "trophies"]);

function GameTabs({ gameId, tabs, current }: { gameId: string; tabs: Tab[]; current: Tab }) {
  const { t } = useTranslation();
  if (tabs.length < 2) return null;

  return (
    <Tabs aria-label={t("gameTabs.label")}>
      {tabs.map((tab) => (
        <TabRouterLink
          key={tab.id}
          to="/games/$gameId"
          params={{ gameId }}
          search={{ tab: tab.id === "about" ? undefined : tab.id }}
          current={tab.id === current.id}
          count={tab.count}
          // Switching what is under the tabs, not going somewhere else.
          resetScroll={false}
        >
          {tab.label}
        </TabRouterLink>
      ))}
    </Tabs>
  );
}

interface Tab {
  id: "about" | GameTab;
  label: string;
  count?: string | undefined;
}

function GameView({ gameId }: { gameId: string }) {
  const { t, i18n } = useTranslation();
  const { api } = useApi();
  const language = i18n.language === "ru" ? "ru" : "en";
  const game = useQuery(gameOptions(api, gameId, language));
  const entry = useQuery(entryOptions(api, gameId));
  const tint = useCoverTint(game.data?.coverUrl ?? null);
  // A line in the progress strip opens its set further down and may pick one achievement.
  const [request, setRequest] = useState<AchievementRequest | null>(null);
  const { tab: asked } = useSearch({ from: "/games/$gameId" });
  // From the address the page settled on, the same one the tab was read from: during a move
  // the pending address runs ahead of it.
  const { searchStr, hash } = useRouterState({
    select: ({ resolvedLocation, location }) => resolvedLocation ?? location,
  });
  const navigate = useNavigate({ from: "/games/$gameId" });
  useTitle(game.data?.name);

  const sets = entry.data?.trophies ?? [];
  const number = new Intl.NumberFormat(i18n.language);
  const tabs: Tab[] = [
    { id: "about", label: t("gameTabs.about") },
    ...(sets.length > 0
      ? [
          {
            id: "achievements" as const,
            label: t("gameTabs.achievements"),
            count: t("gameTabs.count", {
              earned: number.format(sets.reduce((total, set) => total + set.earned, 0)),
              total: number.format(sets.reduce((total, set) => total + set.total, 0)),
            }),
          },
        ]
      : []),
    ...(entry.data ? [{ id: "history" as const, label: t("gameTabs.history") }] : []),
  ];
  const wanted = asked ?? (ACHIEVEMENT_HASHES.has(hash) ? "achievements" : undefined);
  const known = entry.data !== undefined;
  const current = tabs.find((tab) => tab.id === wanted) ?? tabs[0] ?? { id: "about", label: "" };
  // An address naming a tab this game lacks, or none at all, shows "About" and says so.
  const isWrongAddress =
    known &&
    (/(^|[?&])tab=/u.test(searchStr)
      ? current.id !== asked
      : wanted !== undefined && asked === undefined);
  useEffect(() => {
    if (!isWrongAddress) return;
    void navigate({
      search: { tab: current.id === "about" ? undefined : current.id },
      ...(current.id === "achievements" ? { hash } : {}),
      replace: true,
      resetScroll: false,
    });
  }, [isWrongAddress, current.id, hash, navigate]);

  // A line of the strip asks once: back on the tab later, the section opens as it usually does.
  const shownTab = useRef(current.id);
  useEffect(() => {
    if (shownTab.current === "achievements" && current.id !== "achievements") setRequest(null);
    shownTab.current = current.id;
  }, [current.id]);

  const openAchievements: OnPick = (key, itemId, event) => {
    event.preventDefault();
    setRequest((before) => ({ key, itemId, n: (before?.n ?? 0) + 1 }));
    void navigate({ search: { tab: "achievements" }, resetScroll: false }).then(() => {
      document.getElementById(ACHIEVEMENTS_ANCHOR)?.scrollIntoView({ block: "start" });
    });
  };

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

  const { name, releaseYear, genres, platforms, summary, summaryLanguage, igdbUrl, coverUrl } =
    game.data;
  const { backgroundUrl, logoUrl } = game.data;
  const services = entry.data?.playtime?.bySource ?? [];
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
          {services.length > 0 ? (
            <GameServices>
              {t("game.services", {
                names: services.map(({ provider }) => serviceName(t, provider)).join(" · "),
              })}
            </GameServices>
          ) : null}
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
      {entry.data ? (
        <Progress
          gameId={gameId}
          playtime={entry.data.playtime}
          trophies={entry.data.trophies}
          onPick={openAchievements}
        />
      ) : null}
      <GameTabs gameId={gameId} tabs={tabs} current={current} />
      {current.id === "about" ? (
        <GameBody>
          {summary ? (
            <GameColumn>
              <LongText
                moreLabel={t("game.showAll")}
                lang={summaryLanguage === language ? undefined : summaryLanguage}
              >
                {summary}
              </LongText>
            </GameColumn>
          ) : null}
          <GameColumn>
            {entry.data ? <Note gameId={gameId} stored={entry.data.note} /> : null}
            <Remove
              gameId={gameId}
              name={name}
              entry={entry.data}
              igdbUrl={igdbUrl}
              imported={Boolean(
                entry.data?.playtime &&
                (!entry.data.playtime.fromDiary || entry.data.playtime.bySource.length > 0),
              )}
            />
          </GameColumn>
        </GameBody>
      ) : null}
      {current.id === "achievements" && entry.data ? (
        <Achievements gameId={gameId} summaries={entry.data.trophies} request={request} />
      ) : null}
      {current.id === "history" ? (
        <History gameId={gameId} name={name} coverUrl={coverUrl} />
      ) : null}
    </>
  );
}

export function Game() {
  const { gameId } = useParams({ from: "/games/$gameId" });

  // Moving from one game to another through search must not carry a note across.
  return <GameView key={gameId} gameId={gameId} />;
}
