import { Popover as BasePopover } from "@base-ui/react/popover";
import { useEffect, useRef, type ComponentProps, type ReactElement, type ReactNode } from "react";
import styles from "./Popover.module.css";

interface PopoverProps {
  /** A real button that takes props and a ref. */
  trigger: ReactElement;
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The bottom menu has no room below it, so its popups open upwards. */
  side?: "bottom" | "top";
  /** For content wider than a menu. */
  wide?: boolean;
  /** A click outside only closes it, instead of also acting on what lies beneath. */
  modal?: boolean;
  children: ReactNode;
}

export function Popover({
  trigger,
  label,
  open,
  onOpenChange,
  side = "bottom",
  wide = false,
  modal = false,
  children,
}: PopoverProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);

  // The popup lives in a portal, so it would outlive a trigger hidden by a breakpoint
  // or scrolled out of view, with nothing on screen left to anchor it or return focus to.
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!open || !trigger) return;

    const observer = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting === false) onOpenChange(false);
    });
    observer.observe(trigger);
    return () => {
      observer.disconnect();
    };
  }, [open, onOpenChange]);

  return (
    <BasePopover.Root
      modal={modal}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <BasePopover.Trigger ref={triggerRef} render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner
          className={styles.positioner}
          side={side}
          align="end"
          sideOffset={8}
          collisionPadding={8}
        >
          <BasePopover.Popup className={wide ? styles.wide : styles.popup} aria-label={label}>
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

export function PopoverList(props: ComponentProps<"ul">) {
  return <ul {...props} className={styles.list} />;
}

export function PopoverLink(props: ComponentProps<"a">) {
  return (
    <li>
      <a {...props} className={styles.link} />
    </li>
  );
}

export function PopoverButton(props: ComponentProps<"button">) {
  return (
    <li>
      <button type="button" {...props} className={styles.link} />
    </li>
  );
}

export function PopoverAccount({ name, email }: { name: string; email: string }) {
  return (
    <div className={styles.account}>
      <div className={styles.accountLine} title={name}>
        {name}
      </div>
      <div className={styles.accountEmail} title={email}>
        {email}
      </div>
    </div>
  );
}
