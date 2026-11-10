import type { EntryChange, EntryState } from "@mainquest/domain";
import { PanelMessage, Popover, QuickButton, RatingInput, StatusOptions } from "@mainquest/ui";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { entryOptions } from "./queries.js";
import { RemoveDialog } from "./RemoveDialog.js";
import { useReportSaveFailed } from "./SaveNotice.js";
import { useEntryChange } from "./useEntryChange.js";

const CHOOSABLE = ["playing", "completed", "want", "dropped"] as const;

const DOUBLE_CLICK_MS = 350;

const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

interface PanelProps {
  gameId: string;
  name: string;
  entry: EntryState | null;
  /** The rating is set beside the button, so the panel leaves it out. */
  statusOnly: boolean;
  imported: boolean;
}

function QuickPanel({ gameId, name, entry, statusOnly, imported }: PanelProps) {
  const { t, i18n } = useTranslation();
  const { api, queryClient } = useApi();
  const [isAsking, setIsAsking] = useState(false);
  const returnFocus = useRef<HTMLElement>(null);
  const isDeciding = useRef(false);
  const reportSaveFailed = useReportSaveFailed();
  const [saveFailed, setSaveFailed] = useState(false);
  // Its own flag, because a later change that goes through must not hide an earlier refusal.
  // Closing the panel doesn't cancel a change on its way, and its refusal still has to
  // reach someone: the panel shows it while open, the screen around it afterwards.
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  const change = useEntryChange({
    gameId,
    entry,
    onFailed: () => {
      if (isOpen.current) setSaveFailed(true);
      else reportSaveFailed();
    },
  });
  const save = (next: EntryChange) => {
    setSaveFailed(false);
    change.mutate(next);
  };

  const remove = () => {
    setSaveFailed(false);
    change.mutate(null);
  };

  // Nothing to lose goes at once. Another device may have added a rating or a note this card
  // doesn't know of, so the server is asked, and when it can't say, the person is.
  const removeOrAsk = async () => {
    if (isDeciding.current) return;
    isDeciding.current = true;
    if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
    // Removing an imported game also keeps it out of later syncs, which nobody should
    // learn by surprise, so that always asks.
    if (imported) {
      isDeciding.current = false;
      setIsAsking(true);
      return;
    }
    // The panel stays through the pause, because the second click of a double click would
    // otherwise land on whatever lies beneath it: another game, or nothing to ignore it.
    const [saved] =
      entry?.rating === null
        ? await Promise.all([
            queryClient.query(entryOptions(api, gameId)).catch(() => undefined),
            pause(DOUBLE_CLICK_MS),
          ])
        : [undefined];
    isDeciding.current = false;
    if (saved === null || (saved?.note === "" && saved.rating === null)) remove();
    else setIsAsking(true);
  };

  const number = new Intl.NumberFormat(i18n.language);
  // "Unsorted" can't be chosen, it is only shown for as long as it is the current status.
  const statuses = entry?.status === "unsorted" ? (["unsorted", ...CHOOSABLE] as const) : CHOOSABLE;

  return (
    <>
      <StatusOptions
        label={t("library.statusGroup")}
        options={statuses.map((value) => ({ value, label: t(`library.status.${value}`) }))}
        value={entry?.status ?? null}
        onChange={(status) => {
          if (status !== "unsorted") save({ status });
        }}
        onReselect={() => void removeOrAsk()}
      />
      {statusOnly ? null : (
        <RatingInput
          label={t("library.ratingGroup")}
          value={entry?.rating ?? null}
          onChange={(rating) => {
            save({ rating });
          }}
          valueLabel={(value) => t("library.ratingValue", { value: number.format(value / 2) })}
          clearLabel={t("library.clearRating")}
        />
      )}
      <PanelMessage>{saveFailed ? t("library.notSaved") : null}</PanelMessage>
      <RemoveDialog
        name={name}
        imported={imported}
        open={isAsking}
        onOpenChange={setIsAsking}
        returnFocus={returnFocus}
        onConfirm={() => {
          setIsAsking(false);
          remove();
        }}
      />
    </>
  );
}

interface QuickStatusProps {
  gameId: string;
  name: string;
  entry: EntryState | null;
  /** Whether the button sits over a cover. */
  onCover?: boolean;
  /** Replaces the small round button, where there is room to say what is chosen. */
  trigger?: ReactElement;
  statusOnly?: boolean;
  /** Came from an import, which the removal has to mention. */
  imported?: boolean;
}

export function QuickStatus({
  gameId,
  name,
  entry,
  onCover,
  trigger,
  statusOnly = false,
  imported = false,
}: QuickStatusProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const label = t(entry ? "library.quick" : "library.add", { name });

  // Removing a game takes its card, and with it the place focus was to return to.
  const wasOpen = useRef(false);
  useEffect(() => {
    wasOpen.current = isOpen;
  }, [isOpen]);
  useEffect(
    () => () => {
      if (!wasOpen.current) return;
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector("main")?.focus();
      });
    },
    [],
  );

  return (
    <Popover
      wide
      // Covers fill the screen, so closing the panel would otherwise open a random game.
      modal
      label={label}
      open={isOpen}
      onOpenChange={setIsOpen}
      trigger={
        trigger ?? (
          <QuickButton
            aria-label={label}
            isNew={entry === null}
            {...(onCover === undefined ? {} : { onCover })}
          />
        )
      }
    >
      <QuickPanel
        gameId={gameId}
        name={name}
        entry={entry}
        statusOnly={statusOnly}
        imported={imported}
      />
    </Popover>
  );
}
