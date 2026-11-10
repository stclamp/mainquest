import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Check } from "iconoir-react";
import type { ComponentProps, KeyboardEvent, MouseEvent, ReactNode, RefObject } from "react";
import styles from "./Selection.module.css";

interface SelectTargetProps {
  checked: boolean;
  /** What a screen reader calls it, the game's name. */
  label: string;
  /** `range` asks to mark everything from the last one marked. */
  onToggle: (range: boolean) => void;
  /** A cover in the grid, or the name in a row of the list. */
  shape: "cover" | "row";
  children: ReactNode;
}

/**
 * Takes the place of the link to a game while games are being chosen. Not a real checkbox:
 * a native one can't hold a cover, and Shift with the space bar has to mark a range.
 */
export function SelectTarget({ checked, label, onToggle, shape, children }: SelectTargetProps) {
  return (
    <div
      role="checkbox"
      tabIndex={0}
      aria-checked={checked}
      aria-label={label}
      className={shape === "cover" ? styles.cover : styles.row}
      onClick={(event: MouseEvent) => {
        // Shift + click would otherwise select the text of the page along the way.
        if (event.shiftKey) window.getSelection()?.removeAllRanges();
        onToggle(event.shiftKey);
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== " ") return;
        // The space bar would otherwise scroll the page.
        event.preventDefault();
        onToggle(event.shiftKey);
      }}
    >
      {children}
      <span className={styles.box} aria-hidden="true">
        {checked ? <Check className={styles.mark} /> : null}
      </span>
    </div>
  );
}

interface SelectionBarProps {
  label: string;
  children: ReactNode;
}

/** Stays at the bottom of the screen while games are being chosen. */
export function SelectionBar({ label, children }: SelectionBarProps) {
  return (
    <div role="toolbar" aria-label={label} className={styles.bar}>
      <div className={styles.barInner}>{children}</div>
    </div>
  );
}

export function SelectionCount({ children }: { children: ReactNode }) {
  return (
    <span className={styles.count} aria-live="polite">
      {children}
    </span>
  );
}

interface BarButtonProps extends ComponentProps<"button"> {
  /** Shown on a computer only, or on a phone only, where a sheet holds the rest. */
  only?: "wide" | "phone";
  /** An action that can't be undone. */
  danger?: boolean;
}

export function BarButton({ only, danger = false, disabled, onClick, ...props }: BarButtonProps) {
  const className = [
    danger ? styles.dangerButton : styles.button,
    only === "wide" ? styles.wideOnly : "",
    only === "phone" ? styles.phoneOnly : "",
  ].join(" ");
  return (
    <button
      type="button"
      {...props}
      className={className}
      // Stays reachable, so a screen reader can still find out what is there.
      aria-disabled={disabled === true || undefined}
      onClick={(event) => {
        if (!disabled) onClick?.(event);
      }}
    />
  );
}

export function BarGroup({ children, only }: { children: ReactNode; only?: "wide" }) {
  return (
    <span className={only === "wide" ? [styles.group, styles.wideOnly].join(" ") : styles.group}>
      {children}
    </span>
  );
}

/** Keeps the last row of the page clear of the bar. */
export function SelectionSpacer() {
  return <div className={styles.spacer} aria-hidden="true" />;
}

interface SheetProps {
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
  children: ReactNode;
}

/** A panel that rises from the bottom of a phone's screen, within reach of a thumb. */
export function Sheet({ title, open, onOpenChange, returnFocus, children }: SheetProps) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={styles.backdrop} />
        <BaseDialog.Popup className={styles.sheet} finalFocus={returnFocus}>
          <BaseDialog.Title className={styles.sheetTitle}>{title}</BaseDialog.Title>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export function SheetButton(props: ComponentProps<"button">) {
  return <button type="button" {...props} className={styles.sheetButton} />;
}
