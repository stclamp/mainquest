import type { LibraryItem, LibrarySort, LibraryStatus } from "@mainquest/contracts";
import {
  ActionRow,
  CoverGrid,
  CoverGridSkeleton,
  CoverImage,
  CoverItem,
  ListBar,
  ListBarSkeleton,
  ListMore,
  MutedText,
  Popover,
  PopoverButton,
  PopoverList,
  SortButton,
  Stars,
  Tabs,
  TextButton,
} from "@mainquest/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import {
  countsOptions,
  listOptions,
  reloadListsNextTime,
  reloadOpenList,
} from "../library/queries.js";
import { QuickStatus } from "../library/QuickStatus.js";
import type { HomeSearch } from "../router.js";
import { CoverRouterLink, TabRouterLink, TextRouterLink } from "../shell/links.js";
import { Page } from "./Page.js";

const FILTERS = ["playing", "completed", "want", "dropped"] as const;
const SORTS: LibrarySort[] = ["recent", "name", "rating", "year", "added"];
const DEFAULT_SORT: LibrarySort = "recent";
const PAGE_SKELETON_COVERS = 12;
const ROW_SKELETON_COVERS = 8;
/** How far ahead of the end the next games are asked for. */
const LOAD_AHEAD_PX = 1000;

const searchFor = (status: LibraryStatus | undefined, sort: LibrarySort): HomeSearch => ({
  ...(status ? { status } : {}),
  ...(sort === DEFAULT_SORT ? {} : { sort }),
});

function useRatingLabel() {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  return (rating: number) => t("library.ratingValue", { value: number.format(rating / 2) });
}

interface GameCardProps {
  game: LibraryItem;
  onFocus: (() => void) | undefined;
}

// One game changing must not render the 800 others.
const GameCard = memo(function GameCard({ game, onFocus }: GameCardProps) {
  const { t } = useTranslation();
  const ratingLabel = useRatingLabel();
  const { gameId, name, coverUrl, status, rating } = game;

  return (
    <CoverItem
      {...(onFocus ? { onFocus } : {})}
      cover={
        <CoverRouterLink to="/games/$gameId" params={{ gameId }} aria-label={name} title={name}>
          <CoverImage src={coverUrl} name={name} />
        </CoverRouterLink>
      }
      button={<QuickStatus gameId={gameId} name={name} entry={{ status, rating }} />}
      caption={
        rating === null ? (
          t(`library.status.${status}`)
        ) : (
          <Stars value={rating} label={ratingLabel(rating)} />
        )
      }
    />
  );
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

function useLoadAhead(onReach: () => void): RefObject<HTMLDivElement | null> {
  const marker = useRef<HTMLDivElement>(null);
  const latest = useRef(onReach);

  useEffect(() => {
    latest.current = onReach;
  });

  useEffect(() => {
    const element = marker.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) latest.current();
      },
      { rootMargin: `0px 0px ${String(LOAD_AHEAD_PX)}px 0px` },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  });

  return marker;
}

export function MyGames() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const { status, sort = DEFAULT_SORT } = useSearch({ from: "/" });
  const counts = useQuery(countsOptions(api));
  const list = useInfiniteQuery(listOptions(api, { status, sort }));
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

  const leaveCurrentView = () => {
    reloadListsNextTime(queryClient);
  };

  if (hasNoGames) {
    return (
      <Page title={t("nav.myGames")} isHome>
        <ActionRow>
          <TextRouterLink to="/connections">{t("home.connectLibrary")}</TextRouterLink>
          <TextRouterLink to="/search">{t("home.findFirstGame")}</TextRouterLink>
        </ActionRow>
      </Page>
    );
  }

  return (
    <Page title={t("nav.myGames")} isHome>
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
        </ListBar>
      )}

      {isWaiting ? <CoverGridSkeleton count={PAGE_SKELETON_COVERS} /> : null}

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

      {games.length > 0 ? (
        <CoverGrid>
          {games.map((game) => (
            <GameCard
              key={game.gameId}
              game={game}
              // Reaches the end from the keyboard too, wherever the page is scrolled to.
              onFocus={game.gameId === lastGameId ? loadMore : undefined}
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
