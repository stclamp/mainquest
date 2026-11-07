import type { SearchGame } from "@mainquest/contracts";
import {
  SearchBlock,
  SearchBox,
  SearchLine,
  SearchList,
  SearchSkeleton,
  SearchStatus,
} from "@mainquest/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EntrySummary, useShownEntry } from "../library/GameCard.js";
import { QuickStatus } from "../library/QuickStatus.js";
import { CatalogNotConfigured } from "../search/CatalogNotice.js";
import { useDebounced } from "../search/useDebounced.js";
import {
  MIN_QUERY_LENGTH,
  SEARCH_DELAY_MS,
  splitRows,
  useGameSearch,
} from "../search/useGameSearch.js";
import { useSearchInput } from "../search/useSearchInput.js";
import { SearchMoreRouterLink, SearchRowRouterLink } from "./links.js";

const SKELETON_ROWS = 3;

interface GameRowProps {
  game: SearchGame;
  onOpen: () => void;
}

function GameRow({ game, onOpen }: GameRowProps) {
  const { id, name, coverUrl, releaseYear } = game;
  const entry = useShownEntry(id, game.entry);

  return (
    <SearchRowRouterLink
      to="/games/$gameId"
      params={{ gameId: id }}
      name={name}
      coverUrl={coverUrl}
      details={
        <>
          {releaseYear}
          {entry ? (
            <span>
              <EntrySummary {...entry} />
            </span>
          ) : null}
        </>
      }
      // Only a game that came up as new has one, also once it has been added from here.
      {...(game.entry
        ? {}
        : { button: <QuickStatus gameId={id} name={name} entry={entry} onCover={false} /> })}
      onClick={onOpen}
    />
  );
}

interface SuggestionsProps {
  query: string;
  onOpenGame: () => void;
  onOpenResults: () => void;
}

// Apart from the field, so that nothing is asked for or kept while the list is closed.
function Suggestions({ query, onOpenGame, onOpenResults }: SuggestionsProps) {
  const { t } = useTranslation();
  const search = useGameSearch(query);

  const { ownRows, newRows } = splitRows(search.ownGames.length, search.newGames.length);
  const ownGames = search.ownGames.slice(0, ownRows);
  const newGames = search.newGames.slice(0, newRows);
  const count = search.ownGames.length + search.newGames.length;
  const isOffline = search.catalogState === "unavailable";
  const isUnset = search.catalogState === "unconfigured";
  const { hasAnswer } = search;
  const nothing = hasAnswer && count === 0 && !isOffline && !isUnset && !search.ownFailed;
  // The failures sit in rows, which a screen reader wouldn't otherwise hear appear.
  const failure = [
    search.ownFailed ? t("library.loadFailed") : "",
    isOffline ? t("search.catalogUnavailable") : "",
    isUnset ? t("search.catalogUnconfigured") : "",
  ].filter(Boolean);

  return (
    <>
      <SearchStatus>
        {hasAnswer ? [t("search.found", { count }), ...failure].join(". ") : ""}
      </SearchStatus>
      {search.isWaiting ? <SearchSkeleton rows={SKELETON_ROWS} /> : null}
      <SearchList>
        {search.ownFailed ? <SearchLine>{t("library.loadFailed")}</SearchLine> : null}
        {ownGames.length > 0 ? (
          <SearchBlock title={t("search.mine")}>
            {ownGames.map((game) => (
              <GameRow key={game.id} game={game} onOpen={onOpenGame} />
            ))}
          </SearchBlock>
        ) : null}
        {newGames.length > 0 ? (
          <SearchBlock title={t("search.new")}>
            {newGames.map((game) => (
              <GameRow key={game.id} game={game} onOpen={onOpenGame} />
            ))}
          </SearchBlock>
        ) : null}
        {nothing ? <SearchLine>{t("search.nothing")}</SearchLine> : null}
        {isOffline ? <SearchLine>{t("search.catalogUnavailable")}</SearchLine> : null}
        {isUnset ? (
          <SearchLine>
            <CatalogNotConfigured />
          </SearchLine>
        ) : null}
        <SearchMoreRouterLink to="/search" search={{ q: query }} onClick={onOpenResults}>
          {t("search.all")}
        </SearchMoreRouterLink>
      </SearchList>
    </>
  );
}

export function SearchField() {
  const { t } = useTranslation();
  const { value, setValue, submit, onSearchScreen, focusKey } = useSearchInput();
  const [isOpen, setIsOpen] = useState(false);

  const text = value.trim();
  const query = useDebounced(text, SEARCH_DELAY_MS);
  const hasList = !onSearchScreen && Math.min(text.length, query.length) >= MIN_QUERY_LENGTH;

  return (
    <SearchBox
      label={t("search.label")}
      value={value}
      onValueChange={setValue}
      onSubmit={() => {
        setIsOpen(false);
        submit();
      }}
      open={isOpen && hasList}
      onOpenChange={setIsOpen}
      collapsible
      focusKey={focusKey}
    >
      <Suggestions
        query={query}
        onOpenGame={() => {
          setValue("");
          setIsOpen(false);
        }}
        onOpenResults={() => {
          setIsOpen(false);
        }}
      />
    </SearchBox>
  );
}
