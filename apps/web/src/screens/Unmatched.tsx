import type {
  ConnectionProvider,
  ImportItem,
  ImportItemState,
  SearchGame,
} from "@mainquest/contracts";
import {
  ConnectionsColumn,
  CoverImage,
  HiddenStatus,
  ItemList,
  ItemPick,
  ItemPicks,
  ItemRow,
  ItemSearch,
  ItemSearchInput,
  ItemSkeleton,
  ListMore,
  MutedText,
  SearchSkeleton,
  SmallButton,
  TabList,
  TextButton,
} from "@mainquest/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { SectionFailed } from "../admin/SectionFailed.js";
import { itemsOptions, useItemAction } from "../connections/items.js";
import type { ItemAction } from "../connections/items.js";
import { formatPlaytime } from "../connections/format.js";
import { connectionsOptions } from "../connections/queries.js";
import { CatalogNotConfigured } from "../search/CatalogNotice.js";
import { useDebounced } from "../search/useDebounced.js";
import { catalogOptions, MIN_QUERY_LENGTH, SEARCH_DELAY_MS } from "../search/useGameSearch.js";
import { TabRouterLink } from "../shell/links.js";
import { useDelayed } from "../shell/useDelayed.js";
import { useLoadAhead } from "../shell/useLoadAhead.js";
import { Page } from "./Page.js";

const SKELETON_DELAY_MS = 200;
const SKELETON_ROWS = 5;
const PICK_SKELETON_ROWS = 3;
/** Shown at most, the closest first: past that a different title finds it faster. */
const PICKS_MAX = 8;

// A trademark sign in Steam's name would only narrow the catalog's search for nothing.
const searchable = (name: string) => name.replace(/[™®©]/gu, "").trim();

interface FindPanelProps {
  item: ImportItem;
  onPick: (game: SearchGame) => void;
  onClose: () => void;
}

/** The catalog's search, under the row, starting from the name Steam gave the game. */
function FindPanel({ item, onPick, onClose }: FindPanelProps) {
  const { t } = useTranslation();
  const { api } = useApi();
  const [value, setValue] = useState(() => searchable(item.name));
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const query = useDebounced(value.trim(), SEARCH_DELAY_MS);
  const isSearching = query.length >= MIN_QUERY_LENGTH;
  const found = useQuery({ ...catalogOptions(api, query), enabled: isSearching });

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const games = (found.data?.games ?? []).slice(0, PICKS_MAX);
  const isDown = found.isError || found.data?.state === "unavailable";
  const isUnset = found.data?.state === "unconfigured";
  const isEmpty = found.data?.state === "ok" && games.length === 0 && !found.isFetching;

  return (
    <ItemSearch>
      <div
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onClose();
        }}
      >
        <ItemSearchInput
          ref={input}
          aria-label={t("unmatched.searchLabel", { name: item.name })}
          aria-controls={resultsId}
          value={value}
          maxLength={100}
          autoComplete="off"
          spellCheck={false}
          onChange={({ target }) => {
            setValue(target.value);
          }}
        />
        <div id={resultsId} aria-live="polite">
          {isSearching && found.isFetching && !found.data ? (
            <SearchSkeleton rows={PICK_SKELETON_ROWS} />
          ) : null}
          {isDown ? (
            <ListMore>
              <MutedText>{t("unmatched.catalogDown")}</MutedText>
              <TextButton onClick={() => void found.refetch()}>{t("error.retry")}</TextButton>
            </ListMore>
          ) : null}
          {isUnset ? (
            <MutedText>
              <CatalogNotConfigured />
            </MutedText>
          ) : null}
          {isEmpty ? <MutedText>{t("unmatched.nothing")}</MutedText> : null}
          {games.length > 0 && !isDown ? (
            <ItemPicks>
              {games.map((game) => (
                <ItemPick
                  key={game.id}
                  cover={<CoverImage src={game.coverUrl} name="" />}
                  name={game.name}
                  year={game.releaseYear}
                  onClick={() => {
                    onPick(game);
                  }}
                />
              ))}
            </ItemPicks>
          ) : null}
        </div>
      </div>
    </ItemSearch>
  );
}

interface RowProps {
  item: ImportItem;
  state: ImportItemState;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onAction: (action: ItemAction) => void;
}

function Row({ item, state, isOpen, onOpenChange, onAction }: RowProps) {
  const { t } = useTranslation();
  const findButton = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const actions =
    state === "hidden" ? (
      <SmallButton
        aria-label={t("unmatched.unhideLabel", { name: item.name })}
        onClick={() => {
          onAction({ kind: "unhide", item });
        }}
      >
        {t("unmatched.unhide")}
      </SmallButton>
    ) : (
      <>
        <SmallButton
          ref={findButton}
          aria-label={t("unmatched.findLabel", { name: item.name })}
          aria-expanded={isOpen}
          aria-controls={isOpen ? panelId : undefined}
          onClick={() => {
            onOpenChange(!isOpen);
          }}
        >
          {t("unmatched.find")}
        </SmallButton>
        <SmallButton
          aria-label={t("unmatched.hideLabel", { name: item.name })}
          onClick={() => {
            onAction({ kind: "hide", item });
          }}
        >
          {t("unmatched.hide")}
        </SmallButton>
      </>
    );

  return (
    <ItemRow
      data-item-id={item.id}
      name={item.name}
      detail={item.minutes > 0 ? formatPlaytime(t, item.minutes) : null}
      actions={actions}
      panel={
        isOpen ? (
          <div id={panelId}>
            <FindPanel
              item={item}
              onPick={(game) => {
                onAction({ kind: "bind", item, gameId: game.id });
              }}
              onClose={() => {
                onOpenChange(false);
                findButton.current?.focus();
              }}
            />
          </div>
        ) : null
      }
    />
  );
}

function Items({
  provider,
  connectionId,
  state,
}: {
  provider: ConnectionProvider;
  connectionId: string;
  state: ImportItemState;
}) {
  const { t } = useTranslation();
  const { api } = useApi();
  const list = useInfiniteQuery(itemsOptions(api, connectionId, state));
  const action = useItemAction(connectionId, state);
  const [openId, setOpenId] = useState<string>();
  const [announcement, setAnnouncement] = useState<string>();
  const [focusId, setFocusId] = useState<string | null>();
  const rows = useRef<HTMLUListElement>(null);
  const showSkeleton = useDelayed(list.isPending, SKELETON_DELAY_MS);

  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  const { hasNextPage, isFetching, fetchNextPage, isFetchNextPageError } = list;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  const marker = useLoadAhead(() => {
    if (!isFetchNextPageError) loadMore();
  });

  // The row is gone by now, and focus would otherwise fall to the top of the page.
  useEffect(() => {
    if (focusId === undefined) return;
    const target =
      focusId === null
        ? document.querySelector<HTMLElement>("[role=tab][aria-selected=true]")
        : rows.current?.querySelector<HTMLElement>(`[data-item-id="${focusId}"] button`);
    target?.focus();
    setFocusId(undefined);
  }, [focusId, items]);

  const act = (next: ItemAction) => {
    const index = items.findIndex(({ id }) => id === next.item.id);
    const neighbour = items[index + 1] ?? items[index - 1];
    setOpenId(undefined);
    setFocusId(neighbour?.id ?? null);
    const said = {
      bind: "unmatched.bound",
      hide: "unmatched.hiddenDone",
      unhide: "unmatched.unhidden",
    } as const;
    setAnnouncement(t(said[next.kind], { name: next.item.name }));
    action.mutate(next);
  };

  if (list.isPending) return showSkeleton ? <ItemSkeleton rows={SKELETON_ROWS} /> : null;
  if (list.isError && !list.data) {
    return (
      <ListMore>
        <div role="alert">
          <MutedText>{t("unmatched.loadFailed")}</MutedText>
          <TextButton onClick={() => void list.refetch()}>{t("error.retry")}</TextButton>
        </div>
      </ListMore>
    );
  }

  return (
    <>
      {items.length === 0 && !list.isFetching ? (
        <MutedText>
          {state === "hidden"
            ? t("unmatched.noHidden")
            : t("unmatched.allFound", { context: provider })}
        </MutedText>
      ) : null}
      {items.length > 0 ? (
        <ItemList ref={rows}>
          {items.map((item) => (
            <Row
              key={item.id}
              item={item}
              state={state}
              isOpen={openId === item.id}
              onOpenChange={(open) => {
                setOpenId(open ? item.id : undefined);
              }}
              onAction={act}
            />
          ))}
        </ItemList>
      ) : null}
      {list.isFetchingNextPage ? <ItemSkeleton rows={SKELETON_ROWS} /> : null}
      {isFetchNextPageError && !list.isFetchingNextPage ? (
        <ListMore>
          <MutedText>{t("library.moreFailed")}</MutedText>
          <TextButton onClick={loadMore}>{t("error.retry")}</TextButton>
        </ListMore>
      ) : null}
      <div ref={marker} />
      <HiddenStatus>{announcement}</HiddenStatus>
    </>
  );
}

export function Unmatched() {
  const { t } = useTranslation();
  const { api } = useApi();
  const { tab, source } = useSearch({ from: "/connections/unmatched" });
  const provider = source ?? "steam";
  const state: ImportItemState = tab === "hidden" ? "hidden" : "unmatched";
  const connections = useQuery(connectionsOptions(api));
  const connection = connections.data?.cards.find((card) => card.provider === provider)?.connection;
  const counts = useInfiniteQuery({
    ...itemsOptions(api, connection?.id ?? "", state),
    enabled: connection !== undefined && connection !== null,
  }).data?.pages.at(-1)?.counts;
  const panelId = useId();
  const showSkeleton = useDelayed(connections.isPending, SKELETON_DELAY_MS);

  const tabs: { value: ImportItemState; label: string; count: number | undefined }[] = [
    { value: "unmatched", label: t("unmatched.notFound"), count: counts?.unmatched },
    { value: "hidden", label: t("unmatched.hidden"), count: counts?.hidden },
  ];

  return (
    <Page title={t("unmatched.title")}>
      <ConnectionsColumn>
        {connections.isPending && showSkeleton ? <ItemSkeleton rows={SKELETON_ROWS} /> : null}
        {connections.isError && !connections.data ? (
          <SectionFailed onRetry={() => void connections.refetch()} />
        ) : null}
        {connections.data && !connection ? (
          <MutedText>{t("unmatched.allFound", { context: provider })}</MutedText>
        ) : null}
        {connection ? (
          <>
            <TabList aria-label={t("unmatched.tabs", { context: provider })}>
              {tabs.map(({ value, label, count }) => (
                <TabRouterLink
                  key={value}
                  role="tab"
                  aria-controls={panelId}
                  to="/connections/unmatched"
                  search={{
                    ...(value === "hidden" ? { tab: "hidden" as const } : {}),
                    ...(source ? { source } : {}),
                  }}
                  current={value === state}
                  count={count === undefined ? undefined : `(${String(count)})`}
                >
                  {label}
                </TabRouterLink>
              ))}
            </TabList>
            <div id={panelId} role="tabpanel">
              <Items key={state} provider={provider} connectionId={connection.id} state={state} />
            </div>
          </>
        ) : null}
      </ConnectionsColumn>
    </Page>
  );
}
