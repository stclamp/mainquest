import type { EntryChange, EntryState } from "@mainquest/domain";
import { PanelMessage, Popover, QuickButton, RatingInput, StatusOptions } from "@mainquest/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useReportSaveFailed } from "./SaveNotice.js";
import { useEntryChange } from "./useEntryChange.js";

const CHOOSABLE = ["playing", "completed", "want", "dropped"] as const;

interface PanelProps {
  gameId: string;
  entry: EntryState | null;
}

function QuickPanel({ gameId, entry }: PanelProps) {
  const { t, i18n } = useTranslation();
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
      />
      <RatingInput
        label={t("library.ratingGroup")}
        value={entry?.rating ?? null}
        onChange={(rating) => {
          save({ rating });
        }}
        valueLabel={(value) => t("library.ratingValue", { value: number.format(value / 2) })}
        clearLabel={t("library.clearRating")}
      />
      <PanelMessage>{saveFailed ? t("library.notSaved") : null}</PanelMessage>
    </>
  );
}

interface QuickStatusProps {
  gameId: string;
  name: string;
  entry: EntryState | null;
  /** Whether the button sits over a cover. */
  onCover?: boolean;
}

export function QuickStatus({ gameId, name, entry, onCover }: QuickStatusProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const label = t(entry ? "library.quick" : "library.add", { name });

  return (
    <Popover
      wide
      // Covers fill the screen, so closing the panel would otherwise open a random game.
      modal
      label={label}
      open={isOpen}
      onOpenChange={setIsOpen}
      trigger={
        <QuickButton
          aria-label={label}
          isNew={entry === null}
          {...(onCover === undefined ? {} : { onCover })}
        />
      }
    >
      <QuickPanel gameId={gameId} entry={entry} />
    </Popover>
  );
}
