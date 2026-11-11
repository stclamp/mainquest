import type { RecentGame as RecentGameItem } from "@mainquest/contracts";
import {
  CoverImage,
  HiddenStatus,
  ImportLine,
  Progress,
  RecentGame,
  RecentGames,
  SmallButton,
  TextButton,
} from "@mainquest/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { COUNTS_KEY, reloadOpenList, reloadSpotlight } from "../library/queries.js";
import { useReportSaveFailed } from "../library/SaveNotice.js";
import { CoverNameRouterLink } from "../shell/links.js";
import { formatPlayedAt, formatPlaytime } from "./format.js";
import { connectionsOptions, importingConnections, RECENT_KEY, recentOptions } from "./queries.js";

/** How many games the hint names before it only counts the rest. */
const RECENT_SHOWN = 3;

/**
 * The collection grows while an import runs, so the open grid follows it on every check
 * and once more at the end, when the line goes.
 */
export function ImportProgress() {
  const { t } = useTranslation();
  const { api } = useApi();
  const queryClient = useQueryClient();
  const list = useQuery(connectionsOptions(api));
  const importing = importingConnections(list.data);
  const wasImporting = useRef(false);
  const [announcement, setAnnouncement] = useState<string>();

  useEffect(() => {
    if (list.dataUpdatedAt === 0) return;
    const isNow = importing.length > 0;
    if (isNow || wasImporting.current) {
      void queryClient.invalidateQueries({ queryKey: COUNTS_KEY });
      reloadOpenList(queryClient);
    }
    if (isNow && !wasImporting.current) setAnnouncement(t("connections.connected"));
    if (!isNow && wasImporting.current) {
      setAnnouncement(t("connections.importDone"));
      void queryClient.invalidateQueries({ queryKey: RECENT_KEY });
      reloadSpotlight(queryClient);
    }
    wasImporting.current = isNow;
    // Runs on every answer, the repeated ones too: each brings more games.
  }, [list.dataUpdatedAt]);

  return (
    <>
      {importing.map(({ id, provider, progress }) => {
        const done = progress?.done ?? 0;
        const total = progress?.total ?? 0;
        const text =
          total === 0
            ? t("connections.starting", { context: provider })
            : t("connections.importingLabel", { done, total, context: provider });
        return (
          <ImportLine key={id}>
            <span>{text}</span>
            {total === 0 ? null : <Progress label={text} value={done} max={total} />}
          </ImportLine>
        );
      })}
      <HiddenStatus>{announcement}</HiddenStatus>
    </>
  );
}

function RecentEntry({
  game,
  onPlay,
}: {
  game: RecentGameItem;
  onPlay: (game: RecentGameItem) => void;
}) {
  const { t, i18n } = useTranslation();
  const when = formatPlayedAt(i18n.language, game.lastPlayedAt);
  const detail =
    game.minutes === 0
      ? when
      : t("recent.detail", { when, hours: formatPlaytime(t, game.minutes) });

  return (
    <RecentGame
      cover={<CoverImage src={game.coverUrl} name="" />}
      name={
        <CoverNameRouterLink to="/games/$gameId" params={{ gameId: game.gameId }} title={game.name}>
          {game.name}
        </CoverNameRouterLink>
      }
      detail={detail}
      action={
        <SmallButton
          aria-label={t("recent.playLabel", { name: game.name })}
          onClick={() => {
            onPlay(game);
          }}
        >
          {t("recent.play")}
        </SmallButton>
      }
    />
  );
}

/** Games started lately that nobody has sorted yet, each a click away from "playing". */
export function RecentlyPlayed() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const recent = useQuery(recentOptions(api));
  const reportSaveFailed = useReportSaveFailed();
  // Taken off the hint at once; a refusal puts them back.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());

  if (!recent.data) return null;
  const games = recent.data.games.filter(({ gameId }) => !gone.has(gameId));
  if (games.length === 0) return null;
  const shown = games.slice(0, RECENT_SHOWN);
  const more = games.length - shown.length + recent.data.more;

  const take = (ids: string[]) => {
    setGone((before) => new Set([...before, ...ids]));
  };
  const giveBack = (ids: string[]) => {
    setGone((before) => new Set([...before].filter((id) => !ids.includes(id))));
    reportSaveFailed();
  };

  const play = (game: RecentGameItem) => {
    take([game.gameId]);
    api.library.set({ gameId: game.gameId, status: "playing" }).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: COUNTS_KEY });
        reloadOpenList(queryClient);
        reloadSpotlight(queryClient);
      },
      () => {
        giveBack([game.gameId]);
      },
    );
  };

  const hide = () => {
    const ids = shown.map(({ gameId }) => gameId);
    take(ids);
    api.connections.dismissRecent({ gameIds: ids }).catch(() => {
      giveBack(ids);
    });
  };

  return (
    <RecentGames
      title={t("recent.title")}
      hide={<TextButton onClick={hide}>{t("recent.hide")}</TextButton>}
      more={more > 0 ? t("recent.more", { count: more }) : undefined}
    >
      {shown.map((game) => (
        <RecentEntry key={game.gameId} game={game} onPlay={play} />
      ))}
    </RecentGames>
  );
}
