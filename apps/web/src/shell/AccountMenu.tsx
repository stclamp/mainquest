import { Link, useLocation } from "@tanstack/react-router";
import { User } from "iconoir-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const ACCOUNT_PATHS = new Set(["/connections", "/settings", "/admin"]);

interface AccountMenuProps {
  /** The header shows a round icon button, the bottom bar an icon with a caption. */
  variant: "header" | "bottom";
}

export function AccountMenu({ variant }: AccountMenuProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isPressingInside = useRef(false);
  const popupId = useId();
  // Compared with the address, not the route matches: an unknown address below
  // /settings still partly matches that route but shows the not-found screen.
  const { pathname } = useLocation();
  const isAccountScreen = ACCOUNT_PATHS.has(pathname.replace(/\/$/, "").toLowerCase());
  const label = t("nav.account");
  const isBottom = variant === "bottom";

  useEffect(() => {
    if (!isOpen) return;

    function onPointerDown(event: PointerEvent) {
      isPressingInside.current = Boolean(rootRef.current?.contains(event.target as Node));
      if (!isPressingInside.current) setIsOpen(false);
    }

    function onPointerUp() {
      isPressingInside.current = false;
    }

    // Listens on the document because Safari does not focus a button on click,
    // so the key press would never pass through this component.
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      setIsOpen(false);
      triggerRef.current?.focus();
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  const close = () => {
    setIsOpen(false);
  };

  return (
    <div
      ref={rootRef}
      className="account-menu"
      onBlur={(event) => {
        // Focus moves to nothing both when Tab leaves the page and when a press
        // lands on an unfocusable part of the menu. Only the first one is leaving,
        // and closing on the second would remove a link before its click arrives.
        const next = event.relatedTarget;
        const hasLeft = next ? !event.currentTarget.contains(next) : !isPressingInside.current;
        if (hasLeft) close();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={isBottom ? undefined : "avatar"}
        aria-label={isBottom ? undefined : label}
        aria-expanded={isOpen}
        aria-controls={popupId}
        // The bottom bar has no other way to show that an account screen is open.
        aria-current={isBottom && isAccountScreen ? "page" : undefined}
        onClick={() => {
          setIsOpen((open) => !open);
        }}
      >
        <User aria-hidden="true" />
        {isBottom && label}
      </button>
      <div id={popupId} className="account-popup" hidden={!isOpen}>
        <ul>
          <li>
            <Link to="/connections" onClick={close}>
              {t("nav.connections")}
            </Link>
          </li>
          <li>
            <Link to="/settings" onClick={close}>
              {t("nav.settings")}
            </Link>
          </li>
          <li>
            <Link to="/admin" onClick={close}>
              {t("nav.server")}
            </Link>
          </li>
        </ul>
      </div>
    </div>
  );
}
