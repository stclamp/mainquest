import type { LibraryItem, LibraryStatus } from "@mainquest/contracts";
import {
  BarButton,
  BarGroup,
  Button,
  Dialog,
  DialogActions,
  MutedText,
  PanelMessage,
  SelectionBar,
  SelectionCount,
  Sheet,
  SheetButton,
} from "@mainquest/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { isChosen, useBulkRemove, useBulkStatus } from "./useBulk.js";
import type { Chosen, SettableStatus } from "./useBulk.js";

const STATUSES: SettableStatus[] = ["playing", "completed", "want", "dropped"];
const NOTHING: Chosen = { kind: "some", ids: new Set() };

/**
 * Which games are marked under the open filter. A new filter starts with nothing marked, and
 * Shift marks every game between the last one marked and this one.
 */
export function useChoosing(games: LibraryItem[], status: LibraryStatus | undefined) {
  const [chosen, setChosen] = useState<Chosen>(NOTHING);
  const anchor = useRef<string>(undefined);
  const latest = useRef({ games, chosen });
  latest.current = { games, chosen };

  const clear = useCallback(() => {
    setChosen(NOTHING);
    anchor.current = undefined;
  }, []);

  useEffect(clear, [status, clear]);

  // Stable, so that marking one cover doesn't render the 800 others.
  const toggle = useCallback((gameId: string, range: boolean) => {
    const { games: shown, chosen: current } = latest.current;
    const target = shown.find((game) => game.gameId === gameId);
    if (!target) return;
    const mark = !isChosen(current, target);
    const from = range && anchor.current ? shown.findIndex((g) => g.gameId === anchor.current) : -1;
    const to = shown.indexOf(target);
    const span = from === -1 ? [target] : shown.slice(Math.min(from, to), Math.max(from, to) + 1);
    anchor.current = gameId;

    setChosen((before) => {
      if (before.kind === "some") {
        const ids = new Set(before.ids);
        for (const game of span) {
          if (mark) ids.add(game.gameId);
          else ids.delete(game.gameId);
        }
        return { kind: "some", ids };
      }
      const except = new Set(before.except);
      for (const game of span) {
        if (mark) except.delete(game.gameId);
        else except.add(game.gameId);
      }
      return { ...before, except };
    });
  }, []);

  const chooseAll = useCallback(() => {
    setChosen({ kind: "all", status, except: new Set() });
    anchor.current = undefined;
  }, [status]);

  return { chosen, toggle, chooseAll, clear };
}

interface ChoosingBarProps {
  chosen: Chosen;
  /** How many games the filter holds, the ones not loaded yet too. */
  total: number;
  games: LibraryItem[];
  onChooseAll: () => void;
  /** Called after an action: what was marked is done with. */
  onDone: () => void;
  onLeave: () => void;
}

export function ChoosingBar({
  chosen,
  total,
  games,
  onChooseAll,
  onDone,
  onLeave,
}: ChoosingBarProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const setStatus = useBulkStatus();
  const remove = useBulkRemove(api, queryClient);
  const [isAsking, setIsAsking] = useState(false);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const statusButton = useRef<HTMLButtonElement>(null);

  const count = useMemo(
    () => (chosen.kind === "some" ? chosen.ids.size : Math.max(0, total - chosen.except.size)),
    [chosen, total],
  );
  const isEmpty = count === 0;
  // Under "all" the games not loaded yet may be imported too, so loaded ones speak for them.
  const hasImported = games.some((game) => game.imported && isChosen(chosen, game));

  const apply = (status: SettableStatus) => {
    if (isEmpty) return;
    setIsSheetOpen(false);
    setStatus.mutate({ chosen, status, shownGames: games, sent: { count: 0 } });
    onDone();
  };

  const allButton = (
    <BarButton
      only="wide"
      onClick={onChooseAll}
      disabled={chosen.kind === "all" && chosen.except.size === 0}
    >
      {t("select.all", { count: total })}
    </BarButton>
  );

  return (
    <>
      <SelectionBar label={t("select.toolbar")}>
        <SelectionCount>{t("select.count", { count })}</SelectionCount>
        {allButton}
        <BarGroup only="wide">
          {STATUSES.map((status) => (
            <BarButton
              key={status}
              disabled={isEmpty}
              onClick={() => {
                apply(status);
              }}
            >
              {t(`library.status.${status}`)}
            </BarButton>
          ))}
        </BarGroup>
        <BarButton
          only="phone"
          ref={statusButton}
          aria-haspopup="dialog"
          onClick={() => {
            setIsSheetOpen(true);
          }}
        >
          {t("select.status")}
        </BarButton>
        <BarButton
          ref={removeButton}
          danger
          disabled={isEmpty}
          onClick={() => {
            remove.reset();
            setIsAsking(true);
          }}
        >
          {t("select.remove")}
        </BarButton>
        <BarButton onClick={onLeave}>{t("select.done")}</BarButton>
      </SelectionBar>

      <Sheet
        title={t("select.status")}
        open={isSheetOpen}
        onOpenChange={setIsSheetOpen}
        returnFocus={statusButton}
      >
        {STATUSES.map((status) => (
          <SheetButton
            key={status}
            aria-disabled={isEmpty || undefined}
            onClick={() => {
              apply(status);
            }}
          >
            {t(`library.status.${status}`)}
          </SheetButton>
        ))}
        <SheetButton
          onClick={() => {
            onChooseAll();
            setIsSheetOpen(false);
          }}
        >
          {t("select.all", { count: total })}
        </SheetButton>
      </Sheet>

      <Dialog
        title={t("select.removeTitle", { count })}
        open={isAsking}
        onOpenChange={(open) => {
          // The answer decides what the window shows next, so it stays open until then.
          if (!remove.isPending) setIsAsking(open);
        }}
        returnFocus={removeButton}
      >
        <MutedText>{t("select.removeHint")}</MutedText>
        {hasImported ? <MutedText>{t("select.removeImported")}</MutedText> : null}
        <PanelMessage>{remove.isError ? t("library.notSaved") : null}</PanelMessage>
        <DialogActions>
          <Button
            variant="danger"
            busy={remove.isPending}
            onClick={() => {
              remove.mutate(chosen, {
                onSuccess: () => {
                  setIsAsking(false);
                  onDone();
                },
              });
            }}
          >
            {t("select.remove")}
          </Button>
          <Button
            onClick={() => {
              setIsAsking(false);
            }}
          >
            {t("library.cancel")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
