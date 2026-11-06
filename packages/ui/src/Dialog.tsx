import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type { ComponentProps, ReactNode, RefObject } from "react";
import styles from "./Dialog.module.css";

interface DialogProps {
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus lands on closing, normally the button that opened it. */
  returnFocus: RefObject<HTMLElement | null>;
  children: ReactNode;
}

export function Dialog({ title, open, onOpenChange, returnFocus, children }: DialogProps) {
  return (
    <BaseDialog.Root
      open={open}
      // A stray tap would otherwise lose a link that is only ever shown once.
      disablePointerDismissal
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={styles.backdrop} />
        <BaseDialog.Popup className={styles.popup} finalFocus={returnFocus}>
          <BaseDialog.Title className={styles.title}>{title}</BaseDialog.Title>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}

export function DialogList(props: ComponentProps<"ul">) {
  return <ul {...props} className={styles.list} />;
}

export function DialogListButton(props: ComponentProps<"button">) {
  return (
    <li>
      <button type="button" {...props} className={styles.listButton} />
    </li>
  );
}
