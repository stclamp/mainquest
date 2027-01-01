import { librarySortSchema, libraryStatusSchema } from "@mainquest/contracts";
import type { LibrarySort, LibraryStatus } from "@mainquest/contracts";
import { AuthFrame, Splash } from "@mainquest/ui";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  parseSearchWith,
  redirect,
  stringifySearchWith,
  useRouterState,
  type RouterHistory,
} from "@tanstack/react-router";
import type { ApiClient } from "./api.js";
import { normalizePath, safeNext } from "./auth/redirect.js";
import { authStateOptions } from "./auth/session.js";
import { followAccount } from "./i18n.js";
import { spotlightOptions, viewOptions } from "./library/queries.js";
import { Backups } from "./admin/Backups.js";
import { Jobs } from "./admin/Jobs.js";
import { ApiKeys } from "./admin/ApiKeys.js";
import { People } from "./admin/People.js";
import { Admin } from "./screens/Admin.js";
import { Connections } from "./screens/Connections.js";
import { Diary } from "./screens/Diary.js";
import { Game } from "./screens/Game.js";
import { Invite } from "./screens/Invite.js";
import { Login } from "./screens/Login.js";
import { MyGames } from "./screens/MyGames.js";
import { NotFound } from "./screens/NotFound.js";
import { Reset } from "./screens/Reset.js";
import { Search } from "./screens/Search.js";
import { ScreenError } from "./screens/ScreenError.js";
import { ServerDown } from "./screens/ServerDown.js";
import { Settings, SettingsIndex } from "./screens/Settings.js";
import { Setup } from "./screens/Setup.js";
import { Stats } from "./screens/Stats.js";
import { StatsYear } from "./screens/StatsYear.js";
import { Unmatched } from "./screens/Unmatched.js";
import { DataSettings } from "./settings/Data.js";
import { Devices } from "./settings/Devices.js";
import { Profile } from "./settings/Profile.js";
import { AppShell } from "./shell/AppShell.js";

const PENDING_DELAY_MS = 200;

interface RouterContext {
  api: ApiClient;
  queryClient: QueryClient;
}

const LINK_SCREEN = /^\/(invite|reset)\/[^/]+$/;

const OUTSIDE_APP = new Set<string>(["/login", "/setup", "/invite/$token", "/reset/$token"]);

function Root() {
  // Read from the rendered screen, not the address: during a redirect the address
  // changes first, and the old screen would briefly render outside the app shell.
  const isOutsideApp = useRouterState({
    select: ({ matches }) => matches.some((match) => OUTSIDE_APP.has(match.routeId)),
  });

  return isOutsideApp ? (
    <AuthFrame>
      <Outlet />
    </AuthFrame>
  ) : (
    <AppShell />
  );
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  // Runs on every address, known or not, so nothing renders before this is settled.
  beforeLoad: async ({ context, location, search }) => {
    const { setup, user } = await context.queryClient.query(authStateOptions(context.api));
    // Settled here so the first frame of the app is already in the person's language.
    if (user) await followAccount(user.language);
    const path = normalizePath(location.pathname);

    if (setup === "account") {
      if (path !== "/setup") redirect({ href: "/setup", throw: true });
    } else if (LINK_SCREEN.test(path)) {
      // The token is the permission. An admin locked out halfway through setup gets
      // back in through a reset link, so these stay open at every later stage.
    } else if (setup === "keys") {
      const target = user?.role === "admin" ? "/setup" : "/login";
      if (path !== target) redirect({ href: target, throw: true });
    } else if (user) {
      if (path === "/login" || path === "/setup") {
        redirect({ href: safeNext((search as { next?: string }).next), throw: true });
      }
    } else if (path === "/setup") {
      redirect({ href: "/", throw: true });
    } else if (path !== "/login") {
      redirect({
        to: "/login",
        search: location.href === "/" ? {} : { next: location.href },
        throw: true,
      });
    }
  },
  component: Root,
  notFoundComponent: NotFound,
  errorComponent: ServerDown,
  pendingComponent: Splash,
  pendingMs: PENDING_DELAY_MS,
  pendingMinMs: 0,
});

export interface HomeSearch {
  status?: LibraryStatus | undefined;
  sort?: LibrarySort | undefined;
}

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  // A shared link may hold anything, and whatever isn't valid means the default view.
  validateSearch: ({ status, sort }: Record<string, unknown>): HomeSearch => {
    const parsedSort = librarySortSchema.safeParse(sort).data;
    // Both keys always, because the router keeps any address value not answered for here.
    return {
      status: libraryStatusSchema.safeParse(status).data,
      sort: parsedSort === "recent" ? undefined : parsedSort,
    };
  },
  // The picture on top and the chosen view decide the whole layout, so a screen that
  // appeared without them would jump. A failure of either isn't worth stopping for.
  loader: async ({ context: { api, queryClient } }) => {
    await Promise.allSettled([
      queryClient.query(spotlightOptions(api)),
      queryClient.query(viewOptions(api)),
    ]);
  },
  component: MyGames,
});

export type GameTab = "achievements" | "history";

const gameRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/games/$gameId",
  // "About" is the default and stays out of the address; anything else unknown means it too.
  validateSearch: ({ tab }: Record<string, unknown>): { tab?: GameTab | undefined } => ({
    tab: tab === "achievements" || tab === "history" ? tab : undefined,
  }),
  component: Game,
});

export interface DiarySearch {
  view?: "feed" | "calendar" | undefined;
  month?: string | undefined;
  day?: string | undefined;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/u;
const isDay = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const diaryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/diary",
  // Anything unknown counts as missing; the screen then puts the address right.
  validateSearch: ({ view, month, day }: Record<string, unknown>): DiarySearch => ({
    view: view === "feed" || view === "calendar" ? view : undefined,
    month: typeof month === "string" && MONTH.test(month) ? month : undefined,
    day: isDay(day) ? day : undefined,
  }),
  component: Diary,
});

const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/search",
  // A number or a word like "true" arrives already converted, and is still a game's title.
  validateSearch: ({ q }: Record<string, unknown>): { q?: string } =>
    (typeof q === "string" && q) || typeof q === "number" || typeof q === "boolean"
      ? { q: String(q) }
      : {},
  component: Search,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: ({ next }: Record<string, unknown>): { next?: string } =>
    typeof next === "string" ? { next } : {},
  component: Login,
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  component: Setup,
});

const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$token",
  component: Invite,
});

const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset/$token",
  component: Reset,
});

const connectionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/connections",
  component: Connections,
});

const unmatchedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/connections/unmatched",
  validateSearch: ({
    tab,
    source,
  }: Record<string, unknown>): {
    tab?: "hidden" | undefined;
    source?: "psn" | "xbox" | "epic" | undefined;
  } => ({
    tab: tab === "hidden" ? "hidden" : undefined,
    // Steam is the default, so its links stay as they were.
    source: source === "psn" || source === "xbox" || source === "epic" ? source : undefined,
  }),
  component: Unmatched,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: Settings,
});

const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/",
  component: SettingsIndex,
});

const profileRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "profile",
  component: Profile,
});

const devicesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "devices",
  component: Devices,
});

const dataRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "data",
  component: DataSettings,
});

const peopleRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "people",
  component: People,
});

const keysRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "keys",
  component: ApiKeys,
});

const jobsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "jobs",
  component: Jobs,
});

const backupsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "backups",
  component: Backups,
});

const statsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/stats",
  component: Stats,
});

const YEAR = /^\d{4}$/u;

const statsYearRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/stats/$year",
  beforeLoad: ({ params }) => {
    if (!YEAR.test(params.year)) notFound({ throw: true });
  },
  component: StatsYearScreen,
});

function StatsYearScreen() {
  const { year } = statsYearRoute.useParams();
  return <StatsYear key={year} year={Number(year)} />;
}

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: Admin,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  gameRoute,
  searchRoute,
  connectionsRoute,
  unmatchedRoute,
  loginRoute,
  setupRoute,
  inviteRoute,
  resetRoute,
  settingsRoute.addChildren([
    settingsIndexRoute,
    profileRoute,
    devicesRoute,
    dataRoute,
    peopleRoute,
    keysRoute,
    jobsRoute,
    backupsRoute,
  ]),
  adminRoute,
  diaryRoute,
  statsRoute,
  statsYearRoute,
]);

export function createAppRouter(context: RouterContext, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context,
    defaultErrorComponent: ScreenError,
    scrollRestoration: true,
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
  interface HistoryState {
    /** Tells the sign-in screen that the server never confirmed the last sign-out. */
    signOutFailed?: boolean;
    /** Puts the cursor in the search field on arrival, for links that are an invitation to type. */
    focusSearch?: boolean;
  }
}
