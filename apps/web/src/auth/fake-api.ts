import { vi, type Mock } from "vitest";
import type { ApiClient } from "../api.js";
import type { AuthState, SessionUser } from "./session.js";

export const ADMIN: SessionUser = {
  id: "1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  role: "admin",
  language: null,
};

export const MEMBER: SessionUser = {
  id: "2",
  name: "Bo",
  email: "bo@example.com",
  role: "member",
  language: null,
};

export const LINK = {
  url: "https://games.example.com/invite/abc",
  expiresAt: "2026-11-13T10:00:00.000Z",
};

export const STEAM_CARD = { provider: "steam", available: true, connection: null };

export const NO_GAMES = { all: 0, unsorted: 0, playing: 0, completed: 0, want: 0, dropped: 0 };

const ENTRY = {
  gameId: "1",
  status: "want",
  rating: null,
  note: "",
  addedAt: "2026-11-06T10:00:00.000Z",
  updatedAt: "2026-11-06T10:00:00.000Z",
  playtime: null,
  trophies: [] as unknown[],
};

const GAME = {
  id: "1",
  name: "Hades",
  releaseYear: 2020,
  coverUrl: null,
  genres: [],
  platforms: [],
  summary: null,
  igdbUrl: "https://www.igdb.com/games/hades",
  backgroundUrl: null,
  logoUrl: null,
  fetchedAt: "2026-11-06T10:00:00.000Z",
};

/** Stands in for the server. Tests replace single methods to make them refuse. */
export const NO_STATS = {
  totals: { minutes: 0, games: 0, completed: 0 },
  collection: [],
  years: [],
  topGames: [],
  genres: [],
  platforms: [],
  hoursSince: { day: null, providers: [], notedBefore: false },
  failed: [],
};

export const NO_YEAR = {
  year: 2026,
  hero: null,
  totals: { minutes: 0, games: 0, completed: 0, platinums: 0, earned: 0 },
  months: Array.from({ length: 12 }, () => ({ minutes: 0, game: null, runs: [] })),
  topGames: [],
  genres: [],
  platforms: [],
  achievements: { highlights: [], trophies: 0, steam: 0 },
  years: [],
  hoursSince: { day: null, providers: [], notedBefore: false },
  failed: [],
};

export const NO_XBOX_SIGN_IN = {
  state: "none",
  userCode: null,
  verificationUri: null,
  expiresAt: null,
  gamertag: null,
  signedInAt: null,
  problem: null,
};

export function createFakeApi(state: Partial<AuthState> = {}) {
  return {
    auth: {
      state: vi.fn(() => Promise.resolve({ setup: "done", user: null, ...state })),
      signIn: vi.fn(() => Promise.resolve(ADMIN)),
      signOut: vi.fn(() => Promise.resolve({})),
      createFirstAdmin: vi.fn(() => Promise.resolve(ADMIN)),
      revokeOtherSessions: vi.fn(() => Promise.resolve({ revoked: 1 })),
      updateProfile: vi.fn((input: { name: string }) => Promise.resolve({ ...ADMIN, ...input })),
      changeEmail: vi.fn((input: { newEmail: string }) =>
        Promise.resolve({ ...ADMIN, email: input.newEmail }),
      ),
      changePassword: vi.fn(() => Promise.resolve({})),
      updateLanguage: vi.fn((input: { language: "en" | "ru" }) =>
        Promise.resolve({ ...ADMIN, ...input }),
      ),
      invitePreview: vi.fn(() => Promise.resolve({})),
      acceptInvite: vi.fn(() => Promise.resolve(MEMBER)),
      resetPreview: vi.fn(() => Promise.resolve({})),
      resetPassword: vi.fn(() => Promise.resolve(MEMBER)),
    },
    admin: {
      listUsers: vi.fn(() => Promise.resolve({ users: [ADMIN, MEMBER] })),
      setUserRole: vi.fn(() => Promise.resolve({})),
      deleteUser: vi.fn(() => Promise.resolve({})),
      createResetLink: vi.fn(() => Promise.resolve(LINK)),
      listInvites: vi.fn(() => Promise.resolve({ invites: [] as unknown[] })),
      createInvite: vi.fn(() => Promise.resolve(LINK)),
      revokeInvite: vi.fn(() => Promise.resolve({})),
      listKeys: vi.fn(() =>
        Promise.resolve<Record<string, unknown>>({
          igdb: "missing",
          steam: "missing",
          psn: "missing",
          psnToken: null,
          xbox: NO_XBOX_SIGN_IN,
        }),
      ),
      xboxSignIn: vi.fn(() => Promise.resolve<unknown>(NO_XBOX_SIGN_IN)),
      xboxSignInCancel: vi.fn(() => Promise.resolve<unknown>(NO_XBOX_SIGN_IN)),
      setIgdbKeys: vi.fn(() => Promise.resolve({ verified: true })),
      setSteamKey: vi.fn(() => Promise.resolve({ verified: true })),
      setPsnToken: vi.fn(() => Promise.resolve({ verified: true })),
      notices: vi.fn(() =>
        Promise.resolve<{ psnToken: unknown; xboxSignIn: unknown }>({
          psnToken: null,
          xboxSignIn: null,
        }),
      ),
      deleteKey: vi.fn(() => Promise.resolve({})),
      finishSetup: vi.fn(() => Promise.resolve({})),
      jobs: {
        summary: vi.fn(() => Promise.resolve({ queued: 0, running: 0, failed: [] as unknown[] })),
        retry: vi.fn(() => Promise.resolve({})),
      },
      backups: {
        list: vi.fn(() =>
          Promise.resolve({ backups: [] as unknown[], running: false, failed: null }),
        ),
        create: vi.fn(() => Promise.resolve({})),
      },
    },
    data: {
      importStatus: vi.fn(() => Promise.resolve<{ import: unknown }>({ import: null })),
    },
    catalog: {
      search: vi.fn(() => Promise.resolve({ games: [], state: "ok" })),
      game: vi.fn(() => Promise.resolve(GAME)),
    },
    connections: {
      list: vi.fn(() => Promise.resolve({ cards: [STEAM_CARD], timeZone: null })),
      connect: vi.fn(() => Promise.resolve({})),
      connectEpic: vi.fn(() => Promise.resolve({})),
      sync: vi.fn(() => Promise.resolve({})),
      disconnect: vi.fn(() => Promise.resolve({})),
      setTimeZone: vi.fn(() => Promise.resolve({})),
      recentlyPlayed: vi.fn(() => Promise.resolve({ games: [] as unknown[], more: 0 })),
      dismissRecent: vi.fn(() => Promise.resolve({})),
      items: vi.fn(() =>
        Promise.resolve({
          items: [] as unknown[],
          nextCursor: null,
          counts: { unmatched: 0, hidden: 0 },
        }),
      ),
      bind: vi.fn(() => Promise.resolve({})),
      hide: vi.fn(() => Promise.resolve({})),
      unhide: vi.fn(() => Promise.resolve({})),
      achievements: vi.fn(() => Promise.resolve({ sets: [] as unknown[] })),
    },
    diary: {
      feed: vi.fn(() => Promise.resolve({ days: [] as unknown[], nextBefore: null })),
      range: vi.fn(() => Promise.resolve({ days: [] as unknown[], start: null })),
      strip: vi.fn(() => Promise.resolve({ days: [] as unknown[], hoursSince: null })),
      options: vi.fn(() => Promise.resolve({ platforms: [] as unknown[], defaultPlatform: null })),
      add: vi.fn(() => Promise.resolve({})),
      update: vi.fn(() => Promise.resolve({})),
      remove: vi.fn(() => Promise.resolve({})),
    },
    playthrough: {
      list: vi.fn(() => Promise.resolve([] as unknown[])),
      add: vi.fn(() => Promise.resolve({})),
      update: vi.fn(() => Promise.resolve({})),
      remove: vi.fn(() => Promise.resolve({})),
    },
    stats: {
      overview: vi.fn(() => Promise.resolve(NO_STATS)),
      year: vi.fn(() => Promise.resolve(NO_YEAR)),
    },
    library: {
      list: vi.fn(() => Promise.resolve({ items: [] as unknown[], nextCursor: null })),
      counts: vi.fn(() => Promise.resolve(NO_GAMES)),
      entry: vi.fn(() => Promise.resolve(null)),
      set: vi.fn(() => Promise.resolve(ENTRY)),
      spotlight: vi.fn(() => Promise.resolve(null)),
      view: vi.fn(() => Promise.resolve({ view: "grid6", showNames: false, diaryView: "feed" })),
      setView: vi.fn(() => Promise.resolve({ view: "grid6", showNames: false, diaryView: "feed" })),
      setNote: vi.fn(() => Promise.resolve({ updatedAt: ENTRY.updatedAt })),
      remove: vi.fn(() => Promise.resolve({})),
      bulkSetStatus: vi.fn(() => Promise.resolve({ changed: 0 })),
      bulkRemove: vi.fn(() => Promise.resolve({ removed: 0 })),
    },
  } as unknown as ApiClient & {
    auth: { [K in keyof ApiClient["auth"]]: Mock<() => Promise<unknown>> };
    admin: Record<
      Exclude<keyof ApiClient["admin"], "jobs" | "backups">,
      Mock<() => Promise<unknown>>
    > & {
      jobs: { [K in keyof ApiClient["admin"]["jobs"]]: Mock<(input?: never) => Promise<unknown>> };
      backups: {
        [K in keyof ApiClient["admin"]["backups"]]: Mock<(input?: never) => Promise<unknown>>;
      };
    };
    data: { [K in keyof ApiClient["data"]]: Mock<(input?: never) => Promise<unknown>> };
    catalog: { [K in keyof ApiClient["catalog"]]: Mock<() => Promise<unknown>> };
    connections: {
      [K in keyof ApiClient["connections"]]: Mock<(input?: never) => Promise<unknown>>;
    };
    library: { [K in keyof ApiClient["library"]]: Mock<(input?: never) => Promise<unknown>> };
    diary: { [K in keyof ApiClient["diary"]]: Mock<(input?: never) => Promise<unknown>> };
    playthrough: {
      [K in keyof ApiClient["playthrough"]]: Mock<(input?: never) => Promise<unknown>>;
    };
    stats: { [K in keyof ApiClient["stats"]]: Mock<(input?: never) => Promise<unknown>> };
  };
}
