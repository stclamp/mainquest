import { AvatarButton, BottomNavButton, Popover, PopoverList } from "@mainquest/ui";
import { useLocation } from "@tanstack/react-router";
import { User } from "iconoir-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PopoverRouterLink } from "./links.js";

const ACCOUNT_PATHS = new Set(["/connections", "/settings", "/admin"]);

interface AccountMenuProps {
  /** The header shows a round icon button, the bottom bar an icon with a caption. */
  variant: "header" | "bottom";
}

export function AccountMenu({ variant }: AccountMenuProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  // Compared with the address, not the route matches: an unknown address below
  // /settings still partly matches that route but shows the not-found screen.
  const { pathname } = useLocation();
  const isAccountScreen = ACCOUNT_PATHS.has(pathname.replace(/\/$/, "").toLowerCase());
  const label = t("nav.account");
  const isBottom = variant === "bottom";

  const close = () => {
    setIsOpen(false);
  };

  return (
    <Popover
      label={label}
      open={isOpen}
      onOpenChange={setIsOpen}
      side={isBottom ? "top" : "bottom"}
      trigger={
        isBottom ? (
          // The bottom bar has no other way to show that an account screen is open.
          <BottomNavButton aria-current={isAccountScreen ? "page" : undefined}>
            <User aria-hidden="true" />
            {label}
          </BottomNavButton>
        ) : (
          <AvatarButton aria-label={label}>
            <User aria-hidden="true" />
          </AvatarButton>
        )
      }
    >
      <PopoverList>
        <PopoverRouterLink to="/connections" onClick={close}>
          {t("nav.connections")}
        </PopoverRouterLink>
        <PopoverRouterLink to="/settings" onClick={close}>
          {t("nav.settings")}
        </PopoverRouterLink>
        <PopoverRouterLink to="/admin" onClick={close}>
          {t("nav.server")}
        </PopoverRouterLink>
      </PopoverList>
    </Popover>
  );
}
