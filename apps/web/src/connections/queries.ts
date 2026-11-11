import type { ConnectionItem, ConnectionProvider } from "@mainquest/contracts";
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../api.js";

export type ConnectionsList = Awaited<ReturnType<ApiClient["connections"]["list"]>>;
export type RecentlyPlayed = Awaited<ReturnType<ApiClient["connections"]["recentlyPlayed"]>>;

export const CONNECTIONS_KEY = ["connections", "list"];
export const RECENT_KEY = ["connections", "recent"];

/** Often enough for the count to feel alive, rare enough to cost nothing. */
export const IMPORT_POLL_MS = 3000;

export const isImporting = (connection: ConnectionItem | null | undefined) =>
  connection?.status === "pending" || connection?.status === "syncing";

export const importingConnections = (data: ConnectionsList | undefined) =>
  (data?.cards ?? []).flatMap(({ provider, connection }) =>
    connection && isImporting(connection) ? [{ ...connection, provider }] : [],
  );

export function connectionsOptions(api: ApiClient) {
  return queryOptions({
    queryKey: CONNECTIONS_KEY,
    queryFn: () => api.connections.list(),
    retry: false,
    // Asked again only while something runs in the background.
    refetchInterval: ({ state }) =>
      importingConnections(state.data).length > 0 ? IMPORT_POLL_MS : false,
  });
}

export function recentOptions(api: ApiClient) {
  return queryOptions({
    queryKey: RECENT_KEY,
    queryFn: () => api.connections.recentlyPlayed(),
    retry: false,
  });
}

export function setConnection(
  queryClient: QueryClient,
  provider: ConnectionProvider,
  connection: ConnectionItem | null,
): void {
  queryClient.setQueryData<ConnectionsList>(CONNECTIONS_KEY, (data) =>
    data
      ? {
          ...data,
          cards: data.cards.map((card) =>
            card.provider === provider ? { ...card, connection } : card,
          ),
        }
      : data,
  );
}
