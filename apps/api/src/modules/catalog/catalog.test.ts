import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { game, gameExternalId, libraryEntry } from "@mainquest/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

// The real pacing has a test of its own in the provider, here it would only add waiting.
vi.mock("../../providers/pacer.js", () => ({ createPacer: () => () => Promise.resolve() }));

const KEYS = { igdbClientId: "client-id-value", igdbClientSecret: "client-secret-value" };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

const rawGame = (id: number, name: string, extra: object = {}) => ({
  id,
  name,
  url: `https://www.igdb.com/games/${String(id)}`,
  ...extra,
});

/** Stands in for Twitch and IGDB, and records what was asked of them. */
function createOutside() {
  const state = {
    token: 0,
    rejectToken: "",
    igdbStatus: 200,
    byNameStatus: 200,
    expiresIn: 5000000,
    relevant: [] as object[],
    byName: [] as object[],
    image: (): Response | Promise<Response> =>
      new Response(JPEG, { headers: { "content-type": "image/jpeg" } }),
    steamIds: [] as object[],
    store: (appId: string): Response | Promise<Response> =>
      Response.json({ [appId]: { success: false } }),
  };
  const calls = {
    token: 0,
    games: [] as string[],
    images: [] as string[],
    steamIds: [] as string[],
    store: [] as string[],
  };

  const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
    const url = input instanceof URL ? input.href : (input as string);
    if (url.startsWith("https://store.steampowered.com/")) {
      calls.store.push(url);
      const answer = Promise.resolve(state.store(new URL(url).searchParams.get("appids") ?? ""));
      const signal = init?.signal;
      if (!signal) return answer;
      // The real fetch gives up when its signal does, which is how the deadline works.
      const aborted = new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
      return Promise.race([answer, aborted]);
    }
    if (url.endsWith("/external_games")) {
      calls.steamIds.push(init?.body as string);
      return Promise.resolve(Response.json(state.steamIds));
    }
    if (url.startsWith("https://id.twitch.tv/")) {
      calls.token += 1;
      state.token += 1;
      return Promise.resolve(
        Response.json({
          access_token: `token-${String(state.token)}`,
          expires_in: state.expiresIn,
        }),
      );
    }
    if (url.startsWith("https://api.igdb.com/")) {
      const body = init?.body as string;
      calls.games.push(body);
      const auth = new Headers(init?.headers).get("authorization");
      if (auth === `Bearer ${state.rejectToken}`) {
        return Promise.resolve(new Response("", { status: 401 }));
      }
      if (state.igdbStatus !== 200) {
        return Promise.resolve(new Response("", { status: state.igdbStatus }));
      }
      const isSearch = body.includes("search ");
      if (!isSearch && state.byNameStatus !== 200) {
        return Promise.resolve(new Response("", { status: state.byNameStatus }));
      }
      return Promise.resolve(Response.json(isSearch ? state.relevant : state.byName));
    }
    calls.images.push(url);
    return Promise.resolve(state.image());
  });

  return { fetch, state, calls };
}

let outside: ReturnType<typeof createOutside>;
let server: TestServer;
let cookie: string;

async function start(environmentKeys: Record<string, string> = KEYS) {
  outside = createOutside();
  server = createTestServer({ fetch: outside.fetch, environmentKeys });
  ({ cookie } = await server.createFirstAdmin());
  outside.fetch.mockClear();
}

interface SearchBody {
  state: string;
  games: { id: string; name: string; releaseYear: number | null; coverUrl: string | null }[];
}

const search = async (q: string, limit?: number, as = cookie) => {
  const query = new URLSearchParams({ q, ...(limit ? { limit: String(limit) } : {}) });
  const response = await server.request(`/api/catalog/search?${query.toString()}`, { cookie: as });
  return { status: response.status, body: (await response.json()) as SearchBody };
};

const image = (target: string, as = cookie) =>
  server.request(`/api/images/${target}`, as === "" ? {} : { cookie: as });

const addToLibrary = (gameId: string, userId: string) => {
  const now = new Date();
  server.db
    .insert(libraryEntry)
    .values({
      id: crypto.randomUUID(),
      userId,
      gameId,
      status: "want",
      addedAt: now,
      updatedAt: now,
    })
    .run();
};

afterEach(() => {
  vi.restoreAllMocks();
  server.close();
});

describe("catalog.search", () => {
  beforeEach(() => start());

  it("puts widely rated games first and saves what it found", async () => {
    outside.state.relevant = [
      rawGame(1, "Cyberpunk Fighting"),
      rawGame(2, "Cyberpunk 2077", {
        total_rating_count: 1684,
        first_release_date: 1607558400,
        cover: { image_id: "co2mjs" },
      }),
    ];
    outside.state.byName = [
      rawGame(2, "Cyberpunk 2077", { total_rating_count: 1684 }),
      rawGame(3, "Cyberpunk 2077: Phantom Liberty", { total_rating_count: 257 }),
    ];

    const { status, body } = await search("cyberpunk");

    expect(status).toBe(200);
    expect(body.state).toBe("ok");
    expect(body.games.map(({ name }) => name)).toEqual([
      "Cyberpunk 2077",
      "Cyberpunk 2077: Phantom Liberty",
      "Cyberpunk Fighting",
    ]);
    expect(body.games[0]).toMatchObject({
      releaseYear: 2020,
      coverUrl: "/api/images/covers/co2mjs",
    });
    expect(server.db.select().from(game).all()).toHaveLength(3);
    expect(server.db.select().from(gameExternalId).all()).toHaveLength(3);
  });

  it("asks IGDB to leave out DLC, bundles and editions", async () => {
    await search("witcher");

    expect(outside.calls.games).toHaveLength(2);
    for (const query of outside.calls.games) {
      expect(query).toContain("version_parent = null");
      expect(query).toContain('"Main Game"');
      expect(query).not.toMatch(/"(DLC|Bundle|Mod|Port)"/);
    }
  });

  it("keeps quotes in the text from breaking out of the query", async () => {
    await search('a"; fields *; \\');

    expect(outside.calls.games[0]).toContain('search "a\\"; fields *; \\\\";');
  });

  it("says which games are in this person's collection and no one else's", async () => {
    await start();
    outside.state.relevant = [rawGame(1, "Hades")];
    await search("hades");
    const member = await server.createMember(cookie);
    const gameId = server.db.select({ id: game.id }).from(game).get()?.id ?? "";
    addToLibrary(gameId, member.id);

    const own = await search("hades", undefined, member.cookie);
    const other = await search("hades");

    expect(own.body.games[0]).toMatchObject({ entry: { status: "want", rating: null } });
    expect(other.body.games[0]).toMatchObject({ entry: null });
  });

  it("answers a repeat from memory, ignoring case and whatever the limit", async () => {
    outside.state.relevant = [rawGame(1, "Hades"), rawGame(2, "Hades II")];
    await search("hades");
    outside.fetch.mockClear();

    const { body } = await search(" HADES ", 1);

    expect(outside.fetch).not.toHaveBeenCalled();
    expect(body).toMatchObject({ state: "ok", games: [{ name: "Hades" }] });
  });

  it("asks IGDB again a day later", async () => {
    await search("hades");
    outside.fetch.mockClear();
    const inADay = Date.now() + 24 * 60 * 60 * 1000 + 1;
    vi.spyOn(Date, "now").mockReturnValue(inADay);

    await search("hades");

    expect(outside.fetch).toHaveBeenCalled();
  });

  it("updates a game seen again instead of adding a second row", async () => {
    outside.state.relevant = [rawGame(1, "Old name")];
    const first = await search("first");
    outside.state.relevant = [rawGame(1, "New name")];

    const second = await search("second");

    expect(server.db.select().from(game).all()).toHaveLength(1);
    expect(second.body.games[0]).toMatchObject({ id: first.body.games[0]?.id, name: "New name" });
  });

  it("gets a new token after a 401, once, without the person noticing", async () => {
    await search("first");
    expect(outside.calls.token).toBe(1);
    outside.state.rejectToken = "token-1";
    outside.calls.games.length = 0;
    outside.state.relevant = [rawGame(1, "Hades")];

    const { body } = await search("second");

    expect(body.state).toBe("ok");
    expect(outside.calls.token).toBe(2);
    expect(outside.calls.games).toHaveLength(4);
  });

  it("reuses a token between searches", async () => {
    await search("first");
    await search("second");

    expect(outside.calls.token).toBe(1);
  });

  it("stops at one retry when IGDB keeps refusing the token", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outside.state.igdbStatus = 401;

    const { status, body } = await search("hades");

    expect({ status, state: body.state }).toEqual({ status: 200, state: "unavailable" });
    expect(outside.calls.games).toHaveLength(4);
    logged.mockRestore();
  });

  it.each([429, 500, 503])("reports %i as unavailable and does not retry", async (code) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outside.state.igdbStatus = code;

    const { status, body } = await search("hades");

    expect(status).toBe(200);
    expect(body).toEqual({ state: "unavailable", games: [] });
    expect(outside.calls.games).toHaveLength(2);
    logged.mockRestore();
  });

  it("reports a failure of either query as unavailable", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outside.state.byNameStatus = 500;
    outside.state.relevant = [rawGame(1, "Hades")];

    expect((await search("hades")).body).toEqual({ state: "unavailable", games: [] });
    logged.mockRestore();
  });

  it("skips a game with no name or address and keeps the rest", async () => {
    outside.state.relevant = [{ id: 1 }, { id: 2, name: "No address" }, rawGame(3, "Hades")];

    const { body } = await search("hades");

    expect(body.state).toBe("ok");
    expect(body.games.map(({ name }) => name)).toEqual(["Hades"]);
  });

  it("gets a new token once the old one has run out", async () => {
    outside.state.expiresIn = 3600;
    await search("first");
    const later = Date.now() + 3600 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);

    await search("second");

    expect(outside.calls.token).toBe(2);
  });

  it("does not remember a failure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outside.state.igdbStatus = 500;
    await search("hades");
    outside.state.igdbStatus = 200;
    outside.state.relevant = [rawGame(1, "Hades")];

    expect((await search("hades")).body.state).toBe("ok");
    logged.mockRestore();
  });

  it("gives up after three seconds", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outside.fetch.mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason as Error);
          });
        }),
    );

    const { status, body } = await search("hades");

    expect({ status, state: body.state }).toEqual({ status: 200, state: "unavailable" });
    logged.mockRestore();
  });

  it("logs neither keys nor tokens", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outside.state.igdbStatus = 500;

    const response = await search("hades");

    const written = JSON.stringify([logged.mock.calls, response]);
    expect(written).not.toContain(KEYS.igdbClientId);
    expect(written).not.toContain(KEYS.igdbClientSecret);
    expect(written).not.toContain("token-1");
    logged.mockRestore();
  });

  it("needs a session", async () => {
    const response = await server.request("/api/catalog/search?q=hades");

    expect(response.status).toBe(401);
    expect(outside.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["one character", "a"],
    ["only spaces", "      "],
    ["over 100 characters", "a".repeat(101)],
  ])("refuses a query of %s", async (_name, q) => {
    expect((await search(q)).status).toBe(400);
  });
});

describe("without keys", () => {
  it("says so and calls nobody", async () => {
    await start({});

    const { status, body } = await search("hades");

    expect(status).toBe(200);
    expect(body).toEqual({ state: "unconfigured", games: [] });
    expect(outside.fetch).not.toHaveBeenCalled();
  });

  it("uses keys saved in settings", async () => {
    await start({});
    await server.request("/api/admin/keys/igdb", {
      cookie,
      body: { clientId: "saved-id", clientSecret: "saved-secret" },
    });
    outside.fetch.mockClear();
    outside.state.relevant = [rawGame(1, "Hades")];

    const { body } = await search("hades");

    expect(body.state).toBe("ok");
    const [, init] = outside.fetch.mock.calls[0] ?? [];
    expect(String(init?.body as URLSearchParams)).toContain("client_id=saved-id");
  });
});

describe("catalog.game", () => {
  beforeEach(() => start());

  const open = async (gameId: string, language = "en") => {
    const response = await server.request(
      `/api/catalog/game?gameId=${gameId}&language=${language}`,
      { cookie },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  it("gives every field of a saved game", async () => {
    outside.state.relevant = [
      rawGame(1, "Hades", {
        summary: "Defy the god of the dead.",
        genres: [{ slug: "role-playing-rpg" }],
        platforms: [{ slug: "win", name: "PC (Microsoft Windows)" }, { name: "No slug" }],
        artworks: [
          { image_id: "ar1", width: 1920 },
          { image_id: "lg1", width: 800, artwork_type: 7, alpha_channel: true },
        ],
      }),
    ];
    const { body: found } = await search("hades");
    const id = found.games[0]?.id ?? "";

    const { body } = await open(id);

    expect(body).toMatchObject({
      name: "Hades",
      summary: "Defy the god of the dead.",
      genres: ["role-playing-rpg"],
      platforms: [{ slug: "win", name: "PC (Microsoft Windows)" }],
      igdbUrl: "https://www.igdb.com/games/1",
      coverUrl: null,
      backgroundUrl: "/api/images/backgrounds/ar1",
      logoUrl: "/api/images/logos/lg1",
    });
  });

  it("gives an empty list for a game with no platforms", async () => {
    outside.state.relevant = [rawGame(1, "Hades")];
    const { body: found } = await search("hades");

    expect((await open(found.games[0]?.id ?? "")).body.platforms).toEqual([]);
  });

  it("answers 404 for an unknown game", async () => {
    expect((await open("nope")).status).toBe(404);
  });

  describe("in Russian", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    // Russian words, kept as escapes.
    const HADES_RU = "\u041f\u0440\u0438\u0432\u0435\u0442 &quot;\u0410\u0438\u0434&quot;.";
    const storeAnswer = (text: string) => (appId: string) =>
      Response.json({ [appId]: { success: true, data: { short_description: text } } });

    const saveHades = async () => {
      outside.state.relevant = [rawGame(113112, "Hades", { summary: "Defy the god of the dead." })];
      const { body } = await search("hades");
      return body.games[0]?.id ?? "";
    };

    beforeEach(() => {
      outside.state.steamIds = [{ uid: "1350500" }, { uid: "1145360" }];
      outside.state.store = storeAnswer(HADES_RU);
    });

    it("takes the store's Russian text, read as characters, under the first Steam ID", async () => {
      const id = await saveHades();

      const { body } = await open(id, "ru");

      expect(body).toMatchObject({
        summary: `\u041f\u0440\u0438\u0432\u0435\u0442 "\u0410\u0438\u0434".`,
        summaryLanguage: "ru",
      });
      expect(outside.calls.steamIds[0]).toContain(
        "where game = 113112 & external_game_source = (1)",
      );
      const asked = new URL(outside.calls.store[0] ?? "").searchParams;
      expect(Object.fromEntries(asked)).toEqual({
        appids: "1145360",
        l: "russian",
        filters: "basic",
        cc: "us",
      });
    });

    it("keeps IGDB's text for the English page and doesn't ask the store", async () => {
      const id = await saveHades();

      const { body } = await open(id, "en");

      expect(body).toMatchObject({ summary: "Defy the god of the dead.", summaryLanguage: "en" });
      expect(outside.calls.store).toEqual([]);
    });

    it("asks the store once, and not again on the next visit", async () => {
      const id = await saveHades();
      await open(id, "ru");

      const { body } = await open(id, "ru");

      expect(body.summaryLanguage).toBe("ru");
      expect(outside.calls.store).toHaveLength(1);
      expect(outside.calls.steamIds).toHaveLength(1);
    });

    it("gives the English text when the store has no Russian one, and remembers that", async () => {
      outside.state.store = storeAnswer("SEGA's legendary Japanese series finally comes to PC.");
      const id = await saveHades();

      const { body } = await open(id, "ru");
      await open(id, "ru");

      expect(body).toMatchObject({ summary: "Defy the god of the dead.", summaryLanguage: "en" });
      expect(outside.calls.store).toHaveLength(1);
    });

    it("gives the English text for a game not on Steam, without asking the store", async () => {
      outside.state.steamIds = [];
      const id = await saveHades();

      const { body } = await open(id, "ru");
      await open(id, "ru");

      expect(body.summaryLanguage).toBe("en");
      expect(outside.calls.store).toEqual([]);
      expect(outside.calls.steamIds).toHaveLength(1);
    });

    it("takes the lowest Steam ID an import linked, without asking IGDB", async () => {
      const id = await saveHades();
      server.db
        .insert(gameExternalId)
        .values({ gameId: id, provider: "steam", externalId: "500" })
        .run();
      server.db
        .insert(gameExternalId)
        .values({ gameId: id, provider: "steam", externalId: "77" })
        .run();

      await open(id, "ru");

      expect(outside.calls.steamIds).toEqual([]);
      expect(new URL(outside.calls.store[0] ?? "").searchParams.get("appids")).toBe("77");
    });

    it("gives English when the store fails, and asks again only after a pause", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      outside.state.store = () => new Response("", { status: 503 });
      const id = await saveHades();

      const { status, body } = await open(id, "ru");
      await open(id, "ru");

      expect(status).toBe(200);
      expect(body.summaryLanguage).toBe("en");
      expect(outside.calls.store).toHaveLength(1);

      outside.state.store = storeAnswer(HADES_RU);
      vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1);
      expect((await open(id, "ru")).body.summaryLanguage).toBe("ru");
      expect(outside.calls.store).toHaveLength(2);
    });

    it("waits for IGDB keys instead of filing the game as having no translation", async () => {
      server.close();
      await start({});
      const id = "01990000-0000-7000-8000-000000000001";
      server.db
        .insert(game)
        .values({
          id,
          name: "Hades",
          genres: [],
          platforms: [],
          summary: "Defy the god of the dead.",
          igdbUrl: "https://www.igdb.com/games/hades",
          fetchedAt: new Date(),
        })
        .run();
      server.db
        .insert(gameExternalId)
        .values({ gameId: id, provider: "igdb", externalId: "1" })
        .run();

      expect((await open(id, "ru")).body.summaryLanguage).toBe("en");
      const [row] = server.db.select().from(game).where(eq(game.id, id)).all();
      expect(row?.summaryRuCheckedAt).toBeNull();
    });

    it("gives English when the store takes longer than 3 seconds", async () => {
      outside.state.store = () => new Promise<Response>(() => undefined);
      const id = await saveHades();
      const started = Date.now();

      const { body } = await open(id, "ru");

      expect(body.summaryLanguage).toBe("en");
      expect(Date.now() - started).toBeGreaterThanOrEqual(2900);
    }, 10_000);

    it("makes one store request for five visits at once", async () => {
      let answer: (response: Response) => void = () => undefined;
      outside.state.store = (appId) =>
        new Promise<Response>((resolve) => {
          answer = () => {
            resolve(storeAnswer(HADES_RU)(appId));
          };
        });
      const id = await saveHades();

      const visits = Promise.all(Array.from({ length: 5 }, () => open(id, "ru")));
      await vi.waitFor(() => {
        expect(outside.calls.store).toHaveLength(1);
      });
      answer(new Response());
      const bodies = await visits;

      expect(bodies.map(({ body }) => body.summaryLanguage)).toEqual(Array(5).fill("ru"));
      expect(outside.calls.store).toHaveLength(1);
    });
  });
});

describe("images", () => {
  beforeEach(async () => {
    await start();
    outside.state.relevant = [
      rawGame(1, "Hades", {
        cover: { image_id: "co1" },
        screenshots: [{ image_id: "sc1", width: 1920 }],
        artworks: [{ image_id: "lg1", width: 800, artwork_type: 5, alpha_channel: true }],
      }),
    ];
    await search("hades");
    outside.calls.images.length = 0;
  });

  const stored = (kind: string) => {
    const folder = path.join(server.dir, "images", kind);
    return existsSync(folder) ? readdirSync(folder) : [];
  };

  it("downloads a cover once, then serves it from disk", async () => {
    const first = await image("covers/co1");

    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/jpeg");
    expect(first.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(JPEG);
    expect(outside.calls.images).toEqual([
      "https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co1.jpg",
    ]);

    const second = await image("covers/co1");

    expect(second.status).toBe(200);
    expect(outside.calls.images).toHaveLength(1);
  });

  it("serves a stored cover while IGDB is down", async () => {
    await image("covers/co1");
    outside.state.image = () => Promise.reject(new Error("down"));

    expect((await image("covers/co1")).status).toBe(200);
  });

  it("makes one download of ten requests at once", async () => {
    const responses = await Promise.all(Array.from({ length: 10 }, () => image("covers/co1")));

    expect(responses.map(({ status }) => status)).toEqual(Array.from({ length: 10 }, () => 200));
    expect(outside.calls.images).toHaveLength(1);
  });

  it("runs at most four downloads at a time", async () => {
    const ids = Array.from({ length: 8 }, (_, index) => `co${String(index + 10)}`);
    outside.state.relevant = ids.map((id, index) =>
      rawGame(index + 10, id, { cover: { image_id: id } }),
    );
    await search("many");
    let running = 0;
    let peak = 0;
    outside.state.image = () => {
      running += 1;
      peak = Math.max(peak, running);
      return new Promise((resolve) => {
        setTimeout(() => {
          running -= 1;
          resolve(new Response(JPEG, { headers: { "content-type": "image/jpeg" } }));
        }, 5);
      });
    };

    await Promise.all(ids.map((id) => image(`covers/${id}`)));

    expect(peak).toBe(4);
  });

  it.each([
    ["an unknown ID", "covers/unknown1"],
    ["a path out of the folder", "covers/..%2f..%2fmainquest.db"],
    ["capital letters", "covers/CO1"],
    ["an unknown kind", "avatars/co1"],
    ["a background of a cover", "backgrounds/co1"],
  ])("refuses %s", async (_name, target) => {
    expect((await image(target)).status).toBe(404);
    expect(outside.calls.images).toEqual([]);
  });

  it("refuses a request without a session", async () => {
    expect((await image("covers/co1", "")).status).toBe(401);
    expect(outside.calls.images).toEqual([]);
  });

  it("does not store what is not a JPEG", async () => {
    outside.state.image = () =>
      new Response("<html>", { headers: { "content-type": "text/html" } });

    expect((await image("covers/co1")).status).toBe(404);
    expect(stored("covers")).toEqual([]);
  });

  it("does not store an empty answer", async () => {
    outside.state.image = () =>
      new Response(new Uint8Array(0), { headers: { "content-type": "image/jpeg" } });

    expect((await image("covers/co1")).status).toBe(404);
    expect(stored("covers")).toEqual([]);
  });

  it("does not store a file over 5 MB, whatever it declares", async () => {
    outside.state.image = () =>
      new Response(new Uint8Array(5 * 1024 * 1024 + 1), {
        headers: { "content-type": "image/jpeg" },
      });

    expect((await image("covers/co1")).status).toBe(404);
    expect(stored("covers")).toEqual([]);
  });

  it("answers 404 and pauses when the file can't be written", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A file where the folder should be, the way a broken disk refuses a write.
    writeFileSync(path.join(server.dir, "images"), "");

    expect((await image("covers/co1")).status).toBe(404);
    expect((await image("covers/co1")).status).toBe(404);
    expect(outside.calls.images).toHaveLength(1);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("pauses for 15 minutes after a failure", async () => {
    outside.state.image = () => new Response("", { status: 500 });

    await image("covers/co1");
    await image("covers/co1");
    expect(outside.calls.images).toHaveLength(1);

    const later = Date.now() + 15 * 60 * 1000 + 1;
    vi.spyOn(Date, "now").mockReturnValue(later);
    outside.state.image = () => new Response(JPEG, { headers: { "content-type": "image/jpeg" } });

    expect((await image("covers/co1")).status).toBe(200);
    expect(outside.calls.images).toHaveLength(2);
  });

  it("fetches the background of a game nobody has in their collection", async () => {
    expect((await image("backgrounds/sc1")).status).toBe(200);
    expect(outside.calls.images).toEqual([
      "https://images.igdb.com/igdb/image/upload/t_1080p/sc1.jpg",
    ]);
  });

  it("fetches a logo as a PNG, which keeps its transparency", async () => {
    outside.state.image = () => new Response(JPEG, { headers: { "content-type": "image/png" } });

    const response = await image("logos/lg1");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(outside.calls.images).toEqual([
      "https://images.igdb.com/igdb/image/upload/t_1080p/lg1.png",
    ]);
  });

  it("doesn't fetch a background no game points to", async () => {
    expect((await image("backgrounds/sc404")).status).toBe(404);
    expect(outside.calls.images).toEqual([]);
  });
});

describe("deleting a person", () => {
  it("removes their entries and leaves the game", async () => {
    await start();
    outside.state.relevant = [rawGame(1, "Hades")];
    await search("hades");
    const member = await server.createMember(cookie);
    const gameId = server.db.select({ id: game.id }).from(game).get()?.id ?? "";
    addToLibrary(gameId, member.id);

    await server.request("/api/admin/users/delete", { cookie, body: { userId: member.id } });

    expect(
      server.db.select().from(libraryEntry).where(eq(libraryEntry.userId, member.id)).all(),
    ).toEqual([]);
    expect(server.db.select().from(game).all()).toHaveLength(1);
  });
});
