import { BottomNavLink, Logo, PopoverLink, TextLink, TopBarLink } from "@mainquest/ui";
import { createLink } from "@tanstack/react-router";

// The design system knows nothing about routing, so router links wrap its anchors here.
export const LogoRouterLink = createLink(Logo);
export const TopBarRouterLink = createLink(TopBarLink);
export const BottomNavRouterLink = createLink(BottomNavLink);
export const PopoverRouterLink = createLink(PopoverLink);
export const TextRouterLink = createLink(TextLink);
