import { Button, Dialog, DialogActions, MutedText, PanelMessage } from "@mainquest/ui";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";

interface RemoveDialogProps {
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  /** Blocks a second removal while the first is on its way. */
  busy?: boolean;
  failed?: boolean;
  /** An imported game would come back with the next sync unless it is said otherwise. */
  imported?: boolean;
}

export function RemoveDialog({
  name,
  open,
  onOpenChange,
  returnFocus,
  onConfirm,
  busy = false,
  failed = false,
  imported = false,
}: RemoveDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      title={t("library.removeTitle", { name })}
      open={open}
      onOpenChange={onOpenChange}
      returnFocus={returnFocus}
    >
      <MutedText>{t("library.removeHint")}</MutedText>
      {imported ? <MutedText>{t("library.removeImported")}</MutedText> : null}
      {imported ? <MutedText>{t("library.removeTrophies")}</MutedText> : null}
      <PanelMessage>{failed ? t("library.notSaved") : null}</PanelMessage>
      <DialogActions>
        <Button variant="danger" busy={busy} onClick={onConfirm}>
          {t("library.remove")}
        </Button>
        <Button
          onClick={() => {
            onOpenChange(false);
          }}
        >
          {t("library.cancel")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
