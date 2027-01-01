import type { LibraryItem, LibrarySort, LibraryStatus } from "@mainquest/contracts";
import {
  ActionRow,
  CoverGrid,
  CoverGridSkeleton,
  GameList,
  GameName,
  Hero,
  ListBar,
  ListBarSkeleton,
  ListMore,
  MutedText,
  SelectionSpacer,
  Popover,
  PopoverButton,
  PopoverList,
  Skeleton,
  SortButton,
  SpotlightCaption,
  Tabs,
  TextButton,
  ToggleButton,
  ViewButton,
  ViewButtons,
} from "@mainquest/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { List, ViewColumns3, ViewGrid } from "iconoir-react";
import { useApi } from "../auth/session.js";
import { TokenNotice } from "../admin/TokenNotice.js";
import { EpicNotice } from "../connections/EpicNotice.js";
import { ImportProgress, RecentlyPlayed } from "../connections/HomeImport.js";
import { ChoosingBar, useChoosing } from "../library/Choosing.js";
import { isChosen } from "../library/useBulk.js";
import { GameCard, GameRow } from "../library/GameCard.js";
import {
  countsOptions,
  listOptions,
  reloadListsNextTime,
  reloadOpenList,
  spotlightOptions,
} from "../library/queries.js";
import { useViewSettings } from "../library/useViewSettings.js";
import { useLoadAhead } from "../shell/useLoadAhead.js";
import type { HomeSearch } from "../router.js";
import {
  SpotlightFillRouterLink,
  SpotlightRouterLink,
  TabRouterLink,
  TextRouterLink,
} from "../shell/links.js";
import { Page } from "./Page.js";

const FILTERS = ["playing", "completed", "want", "dropped"] as const;
const SORTS: LibrarySort[] = ["recent", "name", "rating", "playtime", "year", "added"];
const DEFAULT_SORT: LibrarySort = "recent";
const PAGE_SKELETON_COVERS = 12;
const ROW_SKELETON_COVERS = 8;

const searchFor = (status: LibraryStatus | undefined, sort: LibrarySort): HomeSearch => ({
  ...(status ? { status } : {}),
  ...(sort === DEFAULT_SORT ? {} : { sort }),
});

interface SortMenuProps {
  status: LibraryStatus | undefined;
  sort: LibrarySort;
  onLeave: () => void;
}

function SortMenu({ status, sort, onLeave }: SortMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const current = t(`library.sort.${sort}`);

  return (
    <Popover
      label={t("library.sortLabel")}
      open={isOpen}
      onOpenChange={setIsOpen}
      trigger={<SortButton label={current} aria-label={`${t("library.sortLabel")}: ${current}`} />}
    >
      <PopoverList>
        {SORTS.map((option) => (
          <PopoverButton
            key={option}
            aria-current={option === sort ? "true" : undefined}
            onClick={() => {
              setIsOpen(false);
              if (option === sort) return;
              onLeave();
              void navigate({ to: "/", search: searchFor(status, option) });
            }}
          >
            {t(`library.sort.${option}`)}
          </PopoverButton>
        ))}
      </PopoverList>
    </Popover>
  );
}

function ViewMenu() {
  const { t } = useTranslation();
  const { view, showNames, change } = useViewSettings();

  return (
    <>
      {view === "list" ? null : (
        <ToggleButton
          pressed={showNames}
          onClick={() => {
            change({ showNames: !showNames });
          }}
        >
          {t("library.showNames")}
        </ToggleButton>
      )}
      <ViewButtons label={t("library.viewLabel")}>
        <ViewButton
          desktopOnly
          label={t("library.view.grid6")}
          pressed={view === "grid6"}
          onClick={() => {
            change({ view: "grid6" });
          }}
        >
          <ViewColumns3 aria-hidden="true" />
        </ViewButton>
        <ViewButton
          desktopOnly
          label={t("library.view.grid5")}
          pressed={view === "grid5"}
          onClick={() => {
            change({ view: "grid5" });
          }}
        >
          <ViewGrid aria-hidden="true" />
        </ViewButton>
        {/* A phone has one grid, so from there this only leaves the list. */}
        <ViewButton
          phoneOnly
          label={t("library.view.grid")}
          pressed={view !== "list"}
          onClick={() => {
            if (view === "list") change({ view: "grid6" });
          }}
        >
          <ViewColumns3 aria-hidden="true" />
        </ViewButton>
        <ViewButton
          label={t("library.view.list")}
          pressed={view === "list"}
          onClick={() => {
            change({ view: "list" });
          }}
        >
          <List aria-hidden="true" />
        </ViewButton>
      </ViewButtons>
    </>
  );
}

function Spotlight() {
  const { t } = useTranslation();
  const { api } = useApi();
  const spotlight = useQuery(spotlightOptions(api));

  if (!spotlight.data) return null;
  const { gameId, name, backgroundUrl, logoUrl } = spotlight.data;

  return (
    <Hero
      src={backgroundUrl}
      size="home"
      fill={<SpotlightFillRouterLink to="/games/$gameId" params={{ gameId }} />}
    >
      <SpotlightRouterLink to="/games/$gameId" params={{ gameId }}>
        <SpotlightCaption>{t("library.nowPlaying")}</SpotlightCaption>
        <GameName name={name} logoUrl={logoUrl} heading={false} size="home" />
      </SpotlightRouterLink>
    </Hero>
  );
}

export function MyGames() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const { status, sort = DEFAULT_SORT } = useSearch({ from: "/" });
  const counts = useQuery(countsOptions(api));
  const list = useInfiniteQuery(listOptions(api, { status, sort }));
  const spotlight = useQuery(spotlightOptions(api));
  const { view, showNames } = useViewSettings();
  const router = useRouter();

  // Coming back from a game's page returns to the same spot, so that alone keeps the list.
  // Any other trip away counts as the next time the list is opened.
  useEffect(
    () => () => {
      const { pathname } = router.state.location;
      if (pathname !== "/" && !pathname.startsWith("/games/")) reloadListsNextTime(queryClient);
    },
    [router, queryClient],
  );
  // A game re-rated on an earlier page can sort into a later one and arrive a second time.
  const games = useMemo(() => {
    const byId = new Map<string, LibraryItem>();
    for (const page of list.data?.pages ?? []) {
      for (const game of page.items) {
        if (!byId.has(game.gameId)) byId.set(game.gameId, game);
      }
    }
    return [...byId.values()];
  }, [list.data]);

  const { hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = list;
  // Waits for a reload as well, which asking for more would otherwise silently replace.
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);

  const marker = useLoadAhead(() => {
    if (!isFetchNextPageError) loadMore();
  });

  // The counts decide when known: an empty list in the cache may be older than the first game.
  const hasNoGames = counts.data
    ? counts.data.all === 0
    : status === undefined && list.isSuccess && games.length === 0;
  const isWaiting = games.length === 0 && isFetching && !list.isFetchNextPageError;
  const hasFailed = list.isError && !isFetching && !list.isFetchNextPageError;
  const showUnsorted = status === "unsorted" || Boolean(counts.data?.unsorted);
  const filters = showUnsorted ? (["unsorted", ...FILTERS] as const) : FILTERS;
  const lastGameId = games.at(-1)?.gameId;
  const filterTotal = counts.data?.[status ?? "all"] ?? games.length;

  const [isChoosing, setIsChoosing] = useState(false);
  const { chosen, toggle, chooseAll, clear } = useChoosing(games, status);
  const selectButton = useRef<HTMLButtonElement>(null);
  const canChoose = filterTotal > 0 && games.length > 0;

  const stopChoosing = useCallback(() => {
    setIsChoosing(false);
    clear();
    selectButton.current?.focus();
  }, [clear]);

  // Esc belongs to a window while one is open over the page.
  useEffect(() => {
    if (!isChoosing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("[role=dialog]")) return;
      stopChoosing();
    };
    // Caught on the way down, before a window's own Esc closes it and the check finds nothing.
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [isChoosing, stopChoosing]);

  const leaveCurrentView = () => {
    reloadListsNextTime(queryClient);
  };

  if (hasNoGames) {
    return (
      <Page title={t("nav.myGames")} isHome>
        <TokenNotice />
        <EpicNotice />
        <ImportProgress />
        <ActionRow>
          <TextRouterLink to="/connections">{t("home.connectLibrary")}</TextRouterLink>
          <TextRouterLink to="/search" state={{ focusSearch: true }}>
            {t("home.findFirstGame")}
          </TextRouterLink>
        </ActionRow>
      </Page>
    );
  }

  return (
    <Page title={t("nav.myGames")} isHome hideTitle={Boolean(spotlight.data)}>
      <Spotlight />
      <TokenNotice />
      <EpicNotice />
      <ImportProgress />
      <RecentlyPlayed />
      {/* Stays through a change of view: replacing it would drop the focus on the chosen tab. */}
      {counts.isPending && list.isPending ? (
        <ListBarSkeleton />
      ) : (
        <ListBar>
          <Tabs aria-label={t("library.filters")}>
            <FilterTab
              status={undefined}
              current={status}
              sort={sort}
              label={t("library.all")}
              count={counts.data?.all}
            />
            {filters.map((filter) => (
              <FilterTab
                key={filter}
                status={filter}
                current={status}
                sort={sort}
                label={t(`library.status.${filter}`)}
                count={counts.data?.[filter]}
              />
            ))}
          </Tabs>
          <SortMenu status={status} sort={sort} onLeave={leaveCurrentView} />
          <ToggleButton
            ref={selectButton}
            pressed={isChoosing}
            disabled={!canChoose && !isChoosing}
            onClick={() => {
              if (isChoosing) stopChoosing();
              else setIsChoosing(true);
            }}
          >
            {t("select.select")}
          </ToggleButton>
          <ViewMenu />
        </ListBar>
      )}

      {isWaiting && view === "list" ? <Skeleton rows={PAGE_SKELETON_COVERS} /> : null}
      {isWaiting && view !== "list" ? (
        <CoverGridSkeleton count={PAGE_SKELETON_COVERS} perRow={view === "grid5" ? 5 : 6} />
      ) : null}

      {hasFailed ? (
        <ListMore>
          <div role="alert">
            <MutedText>{t("library.loadFailed")}</MutedText>
            <TextButton onClick={() => void list.refetch()}>{t("error.retry")}</TextButton>
          </div>
        </ListMore>
      ) : null}

      {list.isSuccess && games.length === 0 && !isFetching ? (
        <ListMore>
          <MutedText>{t("library.empty")}</MutedText>
          <TextRouterLink to="/" search={searchFor(undefined, sort)}>
            {t("library.allGames")}
          </TextRouterLink>
        </ListMore>
      ) : null}

      {games.length > 0 && view === "list" ? (
        <GameList>
          {games.map((game) => (
            <GameRow
              key={game.gameId}
              game={game}
              onFocus={game.gameId === lastGameId ? loadMore : undefined}
              checked={isChoosing ? isChosen(chosen, game) : undefined}
              onToggle={isChoosing ? toggle : undefined}
            />
          ))}
        </GameList>
      ) : null}
      {games.length > 0 && view !== "list" ? (
        <CoverGrid perRow={view === "grid5" ? 5 : 6}>
          {games.map((game) => (
            <GameCard
              key={game.gameId}
              game={game}
              showName={showNames}
              filter={status}
              // Reaches the end from the keyboard too, wherever the page is scrolled to.
              onFocus={game.gameId === lastGameId ? loadMore : undefined}
              checked={isChoosing ? isChosen(chosen, game) : undefined}
              onToggle={isChoosing ? toggle : undefined}
            />
          ))}
        </CoverGrid>
      ) : null}

      {isFetchingNextPage ? (
        <ListMore>
          <CoverGridSkeleton count={ROW_SKELETON_COVERS} oneRow />
        </ListMore>
      ) : null}
      {isFetchNextPageError && !isFetchingNextPage ? (
        <ListMore>
          <MutedText>{t("library.moreFailed")}</MutedText>
          <TextButton onClick={loadMore}>{t("error.retry")}</TextButton>
        </ListMore>
      ) : null}
      <div ref={marker} />
      {isChoosing ? (
        <>
          <SelectionSpacer />
          <ChoosingBar
            chosen={chosen}
            total={filterTotal}
            games={games}
            onChooseAll={chooseAll}
            onDone={clear}
            onLeave={stopChoosing}
          />
        </>
      ) : null}
    </Page>
  );
}

interface FilterTabProps {
  status: LibraryStatus | undefined;
  current: LibraryStatus | undefined;
  sort: LibrarySort;
  label: string;
  count: number | undefined;
}

function FilterTab({ status, current, sort, label, count }: FilterTabProps) {
  const { queryClient } = useApi();
  const isCurrent = status === current;

  return (
    <TabRouterLink
      to="/"
      search={searchFor(status, sort)}
      current={isCurrent}
      count={count}
      onClick={() => {
        // Choosing a filter is the moment a list may rearrange itself, the open one too.
        if (isCurrent) reloadOpenList(queryClient);
        else reloadListsNextTime(queryClient);
      }}
    >
      {label}
    </TabRouterLink>
  );
}
