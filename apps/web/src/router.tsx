import {
  createRootRoute,
  createRoute,
  createRouter,
  parseSearchWith,
  stringifySearchWith,
  type RouterHistory,
} from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { en } from "./locales/en.js";
import { MyGames } from "./screens/MyGames.js";
import { NotFound } from "./screens/NotFound.js";
import { ScreenError } from "./screens/ScreenError.js";
import { Section } from "./screens/Section.js";
import { AppShell } from "./shell/AppShell.js";

const rootRoute = createRootRoute({ component: AppShell, notFoundComponent: NotFound });

function sectionRoute<TPath extends string>(path: TPath, title: keyof typeof en.nav) {
  function Screen() {
    const { t } = useTranslation();
    return <Section title={t(`nav.${title}`)} />;
  }

  return createRoute({ getParentRoute: () => rootRoute, path, component: Screen });
}

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: MyGames });

const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/search",
  validateSearch: ({ q }: Record<string, unknown>): { q?: string } =>
    typeof q === "string" && q ? { q } : {},
  component: function SearchScreen() {
    const { t } = useTranslation();
    return <Section title={t("nav.search")} />;
  },
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  searchRoute,
  sectionRoute("/diary", "diary"),
  sectionRoute("/stats", "stats"),
  sectionRoute("/connections", "connections"),
  sectionRoute("/settings", "settings"),
  sectionRoute("/admin", "server"),
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    defaultErrorComponent: ScreenError,
    // Search values stay text. The default parsing would turn a game called
    // "1.0" or "2077" into a number and lose how the title was written.
    parseSearch: parseSearchWith((value) => value),
    stringifySearch: stringifySearchWith(JSON.stringify),
    ...(history ? { history } : {}),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
