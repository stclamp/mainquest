import { ActionRow, MutedText, Skeleton, TextButton } from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { entryOptions } from "../library/queries.js";
import { QuickStatus } from "../library/QuickStatus.js";
import { NotFound } from "./NotFound.js";
import { Page } from "./Page.js";

export function Game() {
  const { t } = useTranslation();
  const { api } = useApi();
  const { gameId } = useParams({ from: "/games/$gameId" });
  const game = useQuery({
    queryKey: ["catalog", "game", gameId],
    queryFn: () => api.catalog.game({ gameId }),
    retry: false,
  });
  const entry = useQuery(entryOptions(api, gameId));

  if (game.error instanceof ORPCError && game.error.code === "GAME_NOT_FOUND") return <NotFound />;

  if (game.isError || entry.isError) {
    return (
      <div role="alert">
        <MutedText>{t("error.title")}</MutedText>
        <TextButton
          onClick={() => {
            void game.refetch();
            void entry.refetch();
          }}
        >
          {t("error.retry")}
        </TextButton>
      </div>
    );
  }

  if (game.isPending || entry.isPending) return <Skeleton />;

  return (
    <Page title={game.data.name}>
      <ActionRow>
        <QuickStatus gameId={gameId} name={game.data.name} entry={entry.data} onCover={false} />
      </ActionRow>
    </Page>
  );
}
