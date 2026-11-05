import {
  AvatarButton,
  AvatarLetter,
  BottomNavButton,
  Popover,
  PopoverAccount,
  PopoverButton,
  PopoverList,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useLocation, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { normalizePath } from "../auth/redirect.js";
import { setSignedOut, useApi, useUser } from "../auth/session.js";
import { PopoverRouterLink } from "./links.js";

const ACCOUNT_PATHS = new Set(["/connections", "/settings", "/admin"]);

interface AccountMenuProps {
  /** The header shows a round icon button, the bottom bar an icon with a caption. */
  variant: "header" | "bottom";
}

export function AccountMenu({ variant }: AccountMenuProps) {
  const { t } = useTranslation();
  const user = useUser();
  const { api, queryClient } = useApi();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  // Compared with the address, not the route matches: an unknown address below
  // /settings still partly matches that route but shows the not-found screen.
  const { pathname } = useLocation();
  const isAccountScreen = ACCOUNT_PATHS.has(normalizePath(pathname));
  const label = t("nav.account");
  const isBottom = variant === "bottom";
  // By code point, so that a name starting with an emoji isn't cut in half.
  const letter = Array.from(user.name)[0]?.toUpperCase();

  const close = () => {
    setIsOpen(false);
  };

  async function signOut() {
    close();
    let failed = false;
    try {
      await api.auth.signOut();
    } catch (error) {
      // A session the server no longer has is exactly what signing out was for.
      failed = !(error instanceof ORPCError && error.code === "UNAUTHORIZED");
    }
    setSignedOut(queryClient);
    await router.navigate({ to: "/login", state: { signOutFailed: failed } });
  }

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
            <AvatarLetter>{letter}</AvatarLetter>
            {label}
          </BottomNavButton>
        ) : (
          <AvatarButton aria-label={label}>
            <AvatarLetter>{letter}</AvatarLetter>
          </AvatarButton>
        )
      }
    >
      <PopoverAccount name={user.name} email={user.email} />
      <PopoverList>
        <PopoverRouterLink to="/connections" onClick={close}>
          {t("nav.connections")}
        </PopoverRouterLink>
        <PopoverRouterLink to="/settings" onClick={close}>
          {t("nav.settings")}
        </PopoverRouterLink>
        {user.role === "admin" ? (
          <PopoverRouterLink to="/admin" onClick={close}>
            {t("nav.server")}
          </PopoverRouterLink>
        ) : null}
        <PopoverButton onClick={() => void signOut()}>{t("nav.signOut")}</PopoverButton>
      </PopoverList>
    </Popover>
  );
}
