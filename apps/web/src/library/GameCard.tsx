import type { LibraryItem, LibraryStatus, SearchGame } from "@mainquest/contracts";
import type { EntryState } from "@mainquest/domain";
import {
  CaptionStart,
  CoverHours,
  CoverImage,
  CoverItem,
  GameListRow,
  SelectTarget,
  Stars,
} from "@mainquest/ui";
import { skipToken, useQuery } from "@tanstack/react-query";
import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { formatPlaytime, serviceName } from "../connections/format.js";
import { CoverNameRouterLink, CoverRouterLink } from "../shell/links.js";
import { shownKey } from "./queries.js";
import { QuickStatus } from "./QuickStatus.js";

function useRatingLabel() {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  return (rating: number) => t("library.ratingValue", { value: number.format(rating / 2) });
}

/** The rating when there is one, otherwise the status. */
export function EntrySummary({ status, rating }: EntryState) {
  const { t } = useTranslation();
  const ratingLabel = useRatingLabel();

  return rating === null ? (
    t(`library.status.${status}`)
  ) : (
    <Stars value={rating} label={ratingLabel(rating)} />
  );
}

/**
 * What a search result says about a game, followed by the changes made on the screen.
 * Never asks the server: the result has said, and a game must not change places under
 * someone who has just added it.
 */
export function useShownEntry(gameId: string, known: EntryState | null): EntryState | null {
  const { data = known } = useQuery<EntryState | null>({
    queryKey: shownKey(gameId),
    queryFn: skipToken,
    initialData: known,
  });
  return data;
}

/** While games are being chosen, a cover marks its game instead of opening it. */
export interface Choosing {
  checked: boolean;
  onToggle: (gameId: string, range: boolean) => void;
}

interface CardProps {
  choosing?: Choosing | undefined;
  gameId: string;
  name: string;
  coverUrl: string | null;
  entry: EntryState | null;
  caption: ReactNode;
  showName?: boolean;
  imported?: boolean;
  onFocus?: (() => void) | undefined;
}

function Card({
  choosing,
  gameId,
  name,
  coverUrl,
  entry,
  caption,
  showName,
  imported,
  onFocus,
}: CardProps) {
  return (
    <CoverItem
      {...(onFocus ? { onFocus } : {})}
      title={showName ? name : undefined}
      cover={
        choosing ? (
          <SelectTarget
            shape="cover"
            checked={choosing.checked}
            label={name}
            onToggle={(range) => {
              choosing.onToggle(gameId, range);
            }}
          >
            <CoverImage src={coverUrl} name={name} />
          </SelectTarget>
        ) : (
          <CoverRouterLink to="/games/$gameId" params={{ gameId }} aria-label={name} title={name}>
            <CoverImage src={coverUrl} name={name} />
          </CoverRouterLink>
        )
      }
      button={
        // Hidden while choosing: a press on the cover marks it, and the button would be in the way.
        choosing ? null : (
          <QuickStatus
            gameId={gameId}
            name={name}
            entry={entry}
            {...(imported === undefined ? {} : { imported })}
          />
        )
      }
      caption={caption}
    />
  );
}

interface GameCardProps {
  game: LibraryItem;
  showName: boolean;
  onFocus?: (() => void) | undefined;
  /** Set while games are being chosen. Kept apart, so the card stays memoised. */
  checked?: boolean | undefined;
  onToggle?: Choosing["onToggle"] | undefined;
  /** The open filter. A game changed away from it stays put, so its new status is written. */
  filter?: LibraryStatus | undefined;
}

// One game changing must not render the 800 others.
export const GameCard = memo(function GameCard({
  game,
  showName,
  onFocus,
  checked,
  onToggle,
  filter,
}: GameCardProps) {
  const { t } = useTranslation();
  const { gameId, name, coverUrl, status, rating, minutes, imported } = game;
  const ratingLabel = useRatingLabel();

  return (
    <Card
      choosing={onToggle ? { checked: checked ?? false, onToggle } : undefined}
      gameId={gameId}
      name={name}
      coverUrl={coverUrl}
      entry={{ status, rating }}
      caption={
        <>
          <CaptionStart>
            {filter !== undefined && status !== filter ? t(`library.status.${status}`) : null}
            {rating === null ? null : <Stars value={rating} label={ratingLabel(rating)} />}
          </CaptionStart>
          {minutes === null ? null : <CoverHours>{formatPlaytime(t, minutes)}</CoverHours>}
        </>
      }
      showName={showName}
      imported={imported}
      onFocus={onFocus}
    />
  );
});

interface GameRowProps {
  game: LibraryItem;
  onFocus?: (() => void) | undefined;
  checked?: boolean | undefined;
  onToggle?: Choosing["onToggle"] | undefined;
}

export const GameRow = memo(function GameRow({ game, onFocus, checked, onToggle }: GameRowProps) {
  const { t } = useTranslation();
  const { gameId, name, coverUrl, releaseYear, status, rating, imported, services } = game;
  const ratingLabel = useRatingLabel();

  return (
    <GameListRow
      {...(onFocus ? { onFocus } : {})}
      // The name is right beside it, and a screen reader shouldn't hear it twice.
      cover={<CoverImage src={coverUrl} name="" />}
      name={
        onToggle ? (
          <SelectTarget
            shape="row"
            checked={checked ?? false}
            label={name}
            onToggle={(range) => {
              onToggle(gameId, range);
            }}
          >
            {name}
          </SelectTarget>
        ) : (
          <CoverNameRouterLink to="/games/$gameId" params={{ gameId }}>
            {name}
          </CoverNameRouterLink>
        )
      }
      year={releaseYear}
      services={services.map((provider) => serviceName(t, provider))}
      servicesLabel={t("library.services")}
      status={t(`library.status.${status}`)}
      rating={rating === null ? null : <Stars value={rating} label={ratingLabel(rating)} />}
      button={
        onToggle ? (
          <span />
        ) : (
          <QuickStatus
            gameId={gameId}
            name={name}
            entry={{ status, rating }}
            onCover={false}
            imported={imported}
          />
        )
      }
    />
  );
});

export function SearchGameCard({ game }: { game: SearchGame }) {
  const { id, name, coverUrl, releaseYear } = game;
  const entry = useShownEntry(id, game.entry);
  const ratingLabel = useRatingLabel();

  return (
    <Card
      gameId={id}
      name={name}
      coverUrl={coverUrl}
      entry={entry}
      // Remakes and sequels share a name and often a dark cover, so the year always stays.
      // The status is left to the section heading and the button: beside the year it doesn't
      // fit a phone's narrow column.
      caption={
        <>
          {releaseYear}
          {entry?.rating == null ? null : (
            <Stars value={entry.rating} label={ratingLabel(entry.rating)} />
          )}
        </>
      }
      showName
    />
  );
}
