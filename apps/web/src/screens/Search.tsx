import {
  CoverGrid,
  CoverGridSkeleton,
  ListMore,
  MAX_QUERY_LENGTH,
  MutedText,
  SearchForm,
  SearchStatus,
  SectionTitle,
  SmallText,
  TextButton,
} from "@mainquest/ui";
import { useMatch, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { SearchGameCard } from "../library/GameCard.js";
import { CatalogNotConfigured } from "../search/CatalogNotice.js";
import { useGameSearch } from "../search/useGameSearch.js";
import { useSearchInput } from "../search/useSearchInput.js";
import { Page } from "./Page.js";

const SKELETON_COVERS = 12;
const IGDB_URL = "https://www.igdb.com";

function Results({ query }: { query: string }) {
  const { t } = useTranslation();
  const search = useGameSearch(query);
  const { ownGames, newGames, catalogState, isSearching } = search;

  if (!isSearching) return <MutedText>{t("search.prompt")}</MutedText>;

  const isOffline = catalogState === "unavailable";
  const isUnset = catalogState === "unconfigured";
  const count = ownGames.length + newGames.length;
  const { hasAnswer } = search;
  const nothing = hasAnswer && count === 0 && !isOffline && !isUnset && !search.ownFailed;
  // Announced every time, because the same failure stays on screen from one query to the next.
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
      {search.isWaiting ? <CoverGridSkeleton count={SKELETON_COVERS} /> : null}

      {ownGames.length > 0 ? (
        <section>
          <SectionTitle>{t("search.mine")}</SectionTitle>
          <CoverGrid>
            {ownGames.map((game) => (
              <SearchGameCard key={game.id} game={game} />
            ))}
          </CoverGrid>
        </section>
      ) : null}

      {search.ownFailed ? (
        <ListMore>
          <div>
            <MutedText>{t("library.loadFailed")}</MutedText>
            <TextButton onClick={search.retryOwn}>{t("error.retry")}</TextButton>
          </div>
        </ListMore>
      ) : null}

      {newGames.length > 0 ? (
        <section>
          <SectionTitle>{t("search.new")}</SectionTitle>
          <CoverGrid>
            {newGames.map((game) => (
              <SearchGameCard key={game.id} game={game} />
            ))}
          </CoverGrid>
        </section>
      ) : null}

      {isOffline ? (
        <ListMore>
          <div>
            <MutedText>{t("search.catalogUnavailable")}</MutedText>
            <TextButton onClick={search.retryCatalog}>{t("error.retry")}</TextButton>
          </div>
        </ListMore>
      ) : null}

      {isUnset ? (
        <ListMore>
          <div>
            <MutedText>
              <CatalogNotConfigured />
            </MutedText>
          </div>
        </ListMore>
      ) : null}

      {nothing ? <MutedText>{t("search.nothingFor", { q: query })}</MutedText> : null}
    </>
  );
}

export function Search() {
  const { t } = useTranslation();
  const { value, setValue, submit, focusKey } = useSearchInput();
  const { history } = useRouter();

  // Both fields have had their chance by now. Left in the entry, the request would take the
  // cursor, and on a phone open the keyboard, again on coming back with the back button.
  useEffect(() => {
    if (focusKey === undefined) return;
    const { href, state } = history.location;
    history.replace(href, { ...state, focusSearch: undefined });
  }, [focusKey, history]);
  // The address rather than the field, so that a shared link shows what its sender saw.
  const address = useMatch({ from: "/search", shouldThrow: false })?.search.q ?? "";

  return (
    <Page title={t("nav.search")}>
      <SearchForm
        label={t("search.label")}
        value={value}
        onValueChange={setValue}
        onSubmit={submit}
        focusKey={focusKey}
      />
      <Results query={address.trim().slice(0, MAX_QUERY_LENGTH)} />
      <SmallText>
        {t("search.dataFrom")}{" "}
        <a href={IGDB_URL} target="_blank" rel="noreferrer">
          IGDB
        </a>
      </SmallText>
    </Page>
  );
}
