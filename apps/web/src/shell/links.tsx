import {
  BottomNavLink,
  CoverLink,
  DiaryCoverLink,
  Logo,
  MainLink,
  PopoverLink,
  RankNameLink,
  SearchMore,
  SearchRow,
  SettingsNavLink,
  ShareLegendLink,
  SpotlightFill,
  SpotlightLink,
  Tab,
  TextLink,
  TopBarLink,
  YearCardLink,
  YearLink,
} from "@mainquest/ui";
import { createLink } from "@tanstack/react-router";
import type { ComponentProps } from "react";

// The design system knows nothing about routing, so router links wrap its anchors here.
export const LogoRouterLink = createLink(Logo);
export const TopBarRouterLink = createLink(TopBarLink);
export const BottomNavRouterLink = createLink(BottomNavLink);
export const PopoverRouterLink = createLink(PopoverLink);
export const TextRouterLink = createLink(TextLink);
export const CoverRouterLink = createLink(CoverLink);
export const DiaryCoverRouterLink = createLink(DiaryCoverLink);
const PlainLink = (props: ComponentProps<"a">) => <a {...props} />;
export const CoverNameRouterLink = createLink(PlainLink);
export const SpotlightRouterLink = createLink(SpotlightLink);
export const SpotlightFillRouterLink = createLink(SpotlightFill);
export const TabRouterLink = createLink(Tab);
export const SearchRowRouterLink = createLink(SearchRow);
export const SearchMoreRouterLink = createLink(SearchMore);
export const SettingsRouterLink = createLink(SettingsNavLink);
export const MainRouterLink = createLink(MainLink);
export const RankNameRouterLink = createLink(RankNameLink);
export const ShareLegendRouterLink = createLink(ShareLegendLink);
export const YearRouterLink = createLink(YearLink);
export const YearCardRouterLink = createLink(YearCardLink);
