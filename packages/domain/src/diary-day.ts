/** The little of a feed event that ordering a day needs. */
export interface DayEvent {
  kind: string;
  game?: { gameId: string } | undefined;
  minutes?: number | null | undefined;
  /** A note's minutes count only when no import already tells of the same evening. */
  counted?: boolean | undefined;
  result?: string | undefined;
  status?: string | undefined;
}

/** What a day of one game came to, its events in the feed's own order. */
export interface DayGame<T extends DayEvent> {
  gameId: string;
  events: T[];
  minutes: number;
  /** The most important event of the game that day; lower is more important. */
  rank: number;
}

export const RANK_TOP = 0;
const RANK_COMPLETED = 1;
const RANK_DROPPED = 2;
const RANK_STARTED = 3;
const RANK_OTHER = 4;

/**
 * How much an event says about the day: a set earned whole first, then a game finished, given
 * up on, begun, and the rest.
 */
export function eventRank(event: DayEvent): number {
  switch (event.kind) {
    case "platinum":
    case "complete":
      return RANK_TOP;
    case "playthroughEnd":
      return event.result === "completed" ? RANK_COMPLETED : RANK_DROPPED;
    case "playthroughStart":
      return RANK_STARTED;
    case "status":
      if (event.status === "completed") return RANK_COMPLETED;
      if (event.status === "dropped") return RANK_DROPPED;
      if (event.status === "playing") return RANK_STARTED;
      return RANK_OTHER;
    default:
      return RANK_OTHER;
  }
}

function minutesOf(event: DayEvent): number {
  if (event.kind === "played") return event.minutes ?? 0;
  if (event.kind === "note" && event.counted === true) return event.minutes ?? 0;
  return 0;
}

/**
 * A day's events put together by game: the most played first, then by what happened. Events
 * about no game or about many, such as an import, are left out.
 */
export function groupDayByGame<T extends DayEvent>(events: readonly T[]): DayGame<T>[] {
  const games = new Map<string, DayGame<T> & { first: number }>();
  events.forEach((event, index) => {
    const gameId = event.game?.gameId;
    if (gameId === undefined) return;
    const group = games.get(gameId) ?? {
      gameId,
      events: [],
      minutes: 0,
      rank: RANK_OTHER,
      first: index,
    };
    group.events.push(event);
    group.minutes += minutesOf(event);
    group.rank = Math.min(group.rank, eventRank(event));
    games.set(gameId, group);
  });
  return [...games.values()]
    .sort((a, b) => b.minutes - a.minutes || a.rank - b.rank || a.first - b.first)
    .map(({ gameId, events: list, minutes, rank }) => ({ gameId, events: list, minutes, rank }));
}
