import { randomUUIDv7 } from "node:crypto";
import { connection, game, importItem, libraryEntry } from "@mainquest/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestServer } from "../../test-server.js";
import type { TestServer } from "../../test-server.js";

interface ListBody {
  items: {
    gameId: string;
    name: string;
    status: string;
    rating: number | null;
    minutes: number | null;
    services: string[];
  }[];
  nextCursor: string | null;
}

let server: TestServer;
let cookie: string;
let adminId: string;

function addGame(name: string, fields: Partial<typeof game.$inferInsert> = {}) {
  const id = randomUUIDv7();
  server.db
    .insert(game)
    .values({
      id,
      name,
      genres: [],
      platforms: [],
      igdbUrl: "https://www.igdb.com/games/test",
      fetchedAt: new Date(),
      ...fields,
    })
    .run();
  return id;
}

/** Writes rows straight to the table, for lists no one would build through the API. */
function addEntry(
  userId: string,
  gameId: string,
  fields: Partial<typeof libraryEntry.$inferInsert> = {},
) {
  const now = new Date();
  server.db
    .insert(libraryEntry)
    .values({
      id: randomUUIDv7(),
      userId,
      gameId,
      status: "want",
      addedAt: now,
      updatedAt: now,
      ...fields,
    })
    .run();
}

async function set(body: object, as = cookie) {
  return server.request("/api/library/set", { body, cookie: as });
}

async function list(query = "", as = cookie) {
  const response = await server.request(`/api/library${query}`, { cookie: as });
  expect(response.status).toBe(200);
  return (await response.json()) as ListBody;
}

const names = async (query: string) => (await list(query)).items.map(({ name }) => name);

beforeEach(async () => {
  server = createTestServer();
  ({ cookie } = await server.createFirstAdmin());
  const state = await server.request("/api/auth/state", { cookie });
  adminId = ((await state.json()) as { user: { id: string } }).user.id;
});

afterEach(() => {
  server.close();
});

describe("library.set", () => {
  it("adds a game with the chosen status", async () => {
    const gameId = addGame("Hades");
    const response = await set({ gameId, status: "want" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ gameId, status: "want", rating: null, note: "" });
  });

  it("files a new game as completed when it is only rated", async () => {
    const gameId = addGame("Hades");
    const response = await set({ gameId, rating: 9 });

    expect(await response.json()).toMatchObject({ status: "completed", rating: 9 });
  });

  it("clears the rating and keeps the status", async () => {
    const gameId = addGame("Hades");
    await set({ gameId, status: "playing", rating: 9 });
    const response = await set({ gameId, rating: null });

    expect(await response.json()).toMatchObject({ status: "playing", rating: null });
  });

  it("refuses a change with nothing in it", async () => {
    expect((await set({ gameId: addGame("Hades") })).status).toBe(400);
  });

  it("refuses to clear the rating of a game that isn't in the collection", async () => {
    expect((await set({ gameId: addGame("Hades"), rating: null })).status).toBe(400);
  });

  it("refuses the unsorted status, which only an import may give", async () => {
    expect((await set({ gameId: addGame("Hades"), status: "unsorted" })).status).toBe(400);
  });

  it.each([0, 11, 2.5])("refuses a rating of %d", async (rating) => {
    expect((await set({ gameId: addGame("Hades"), rating })).status).toBe(400);
  });

  it("answers 404 for an unknown game", async () => {
    expect((await set({ gameId: "nope", status: "want" })).status).toBe(404);
  });

  it("moves a game up the recent order only when something changed", async () => {
    const first = addGame("First");
    const second = addGame("Second");
    addEntry(adminId, first, { status: "playing", updatedAt: new Date(1000) });
    addEntry(adminId, second, { status: "playing", updatedAt: new Date(2000) });

    await set({ gameId: first, status: "playing" });
    expect(await names("")).toEqual(["Second", "First"]);

    await set({ gameId: first, status: "dropped" });
    expect(await names("")).toEqual(["First", "Second"]);
  });
});

describe("library.list", () => {
  it("filters by status", async () => {
    addEntry(adminId, addGame("Hades"), { status: "playing" });
    addEntry(adminId, addGame("Celeste"), { status: "want" });

    expect(await names("?status=want")).toEqual(["Celeste"]);
  });

  it("sorts by name without regard to case or accents", async () => {
    for (const name of ["zork", "Éclair", "Hades", "écho"]) addEntry(adminId, addGame(name));

    expect(await names("?sort=name")).toEqual(["écho", "Éclair", "Hades", "zork"]);
  });

  it("puts games without a rating last", async () => {
    addEntry(adminId, addGame("Unrated"));
    addEntry(adminId, addGame("Low"), { rating: 2 });
    addEntry(adminId, addGame("High"), { rating: 9 });

    expect(await names("?sort=rating")).toEqual(["High", "Low", "Unrated"]);
  });

  it("puts games without a year last", async () => {
    addEntry(adminId, addGame("Undated"));
    addEntry(adminId, addGame("Old", { releaseYear: 1998 }));
    addEntry(adminId, addGame("New", { releaseYear: 2024 }));

    expect(await names("?sort=year")).toEqual(["New", "Old", "Undated"]);
  });

  it("finds games by name in any case, beyond ASCII too", async () => {
    addEntry(adminId, addGame("Éclair 3"));
    addEntry(adminId, addGame("Hades"));

    expect(await names("?q=%C3%A9cl")).toEqual(["Éclair 3"]);
    expect(await names("?q=HAD")).toEqual(["Hades"]);
  });

  it("keeps paging past a game with a very long title", async () => {
    for (const index of [0, 1, 2]) addEntry(adminId, addGame("é".repeat(1000) + String(index)));

    const first = await list("?sort=name&limit=1");
    expect(first.nextCursor).not.toBeNull();
    const second = await list(`?sort=name&limit=1&cursor=${String(first.nextCursor)}`);

    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.gameId).not.toBe(first.items[0]?.gameId);
  });

  it("treats wildcard characters in a search as plain text", async () => {
    addEntry(adminId, addGame("Hades"));

    expect(await names("?q=%25")).toEqual([]);
  });

  it("refuses a cursor it did not issue", async () => {
    const response = await server.request("/api/library?cursor=nonsense", { cookie });
    expect(response.status).toBe(400);
  });

  it.each(["recent", "name", "rating", "year", "added"])(
    "pages through 800 games sorted by %s with no repeats or gaps",
    async (sort) => {
      const expected = new Set<string>();
      for (let index = 0; index < 800; index += 1) {
        const gameId = addGame(`Game ${String(index % 7)}`, {
          releaseYear: index % 3 === 0 ? null : 2000 + (index % 5),
        });
        expected.add(gameId);
        addEntry(adminId, gameId, {
          rating: index % 4 === 0 ? null : (index % 10) + 1,
          // Shared moments, so that the order depends on the tie-break.
          updatedAt: new Date(index % 3),
          addedAt: new Date(index % 3),
        });
      }

      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const query: string = cursor === null ? "" : `&cursor=${cursor}`;
        const page: ListBody = await list(`?sort=${sort}${query}`);
        expect(page.items.length).toBeLessThanOrEqual(100);
        seen.push(...page.items.map(({ gameId }) => gameId));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== null);

      expect(pages).toBe(8);
      expect(seen).toHaveLength(800);
      expect(new Set(seen)).toEqual(expected);
    },
  );
});

describe("library.counts", () => {
  it("counts every status and the total", async () => {
    addEntry(adminId, addGame("A"), { status: "playing" });
    addEntry(adminId, addGame("B"), { status: "playing" });
    addEntry(adminId, addGame("C"), { status: "unsorted" });

    const response = await server.request("/api/library/counts", { cookie });

    expect(await response.json()).toEqual({
      all: 3,
      unsorted: 1,
      playing: 2,
      completed: 0,
      want: 0,
      dropped: 0,
    });
  });
});

describe("library.setNote", () => {
  it("saves the note and answers when", async () => {
    const gameId = addGame("Hades");
    await set({ gameId, status: "playing" });
    const response = await server.request("/api/library/note", {
      body: { gameId, note: "Third run" },
      cookie,
    });

    expect(response.status).toBe(200);
    const entry = await server.request(`/api/library/entry?gameId=${gameId}`, { cookie });
    expect(await entry.json()).toMatchObject({ note: "Third run" });
  });

  it("refuses a note over the limit", async () => {
    const gameId = addGame("Hades");
    await set({ gameId, status: "playing" });
    const response = await server.request("/api/library/note", {
      body: { gameId, note: "x".repeat(10_001) },
      cookie,
    });

    expect(response.status).toBe(400);
  });

  it("answers 404 for a game outside the collection", async () => {
    const response = await server.request("/api/library/note", {
      body: { gameId: addGame("Hades"), note: "Hello" },
      cookie,
    });

    expect(response.status).toBe(404);
  });
});

describe("library.remove", () => {
  it("removes the entry and keeps the game", async () => {
    const gameId = addGame("Hades");
    await set({ gameId, status: "playing" });
    const response = await server.request("/api/library/remove", { body: { gameId }, cookie });

    expect(response.status).toBe(200);
    expect((await list()).items).toEqual([]);
    expect((await set({ gameId, status: "want" })).status).toBe(200);
  });

  it("answers 404 for a game outside the collection", async () => {
    const response = await server.request("/api/library/remove", {
      body: { gameId: addGame("Hades") },
      cookie,
    });

    expect(response.status).toBe(404);
  });
});

describe("library.spotlight", () => {
  const spotlight = async (as = cookie) =>
    (await server.request("/api/library/spotlight", { cookie: as })).json() as Promise<{
      gameId: string;
      backgroundUrl: string;
      logoUrl: string | null;
    } | null>;

  it("answers with nothing when no game being played has a picture", async () => {
    addEntry(adminId, addGame("Plain"), { status: "playing" });
    addEntry(adminId, addGame("Waiting", { backgroundImageId: "bg1" }), { status: "want" });

    expect(await spotlight()).toBeNull();
  });

  it("takes the game changed last among those with a picture", async () => {
    const older = addGame("Older", { backgroundImageId: "bg1" });
    const newer = addGame("Newer", { backgroundImageId: "bg2", logoImageId: "lg2" });
    addEntry(adminId, older, { status: "playing", updatedAt: new Date(1000) });
    addEntry(adminId, newer, { status: "playing", updatedAt: new Date(2000) });
    addEntry(adminId, addGame("Latest, no picture"), { status: "playing" });

    expect(await spotlight()).toMatchObject({
      gameId: newer,
      backgroundUrl: "/api/images/backgrounds/bg2",
      logoUrl: "/api/images/logos/lg2",
    });
  });

  it("only looks at the person asking", async () => {
    addEntry(adminId, addGame("Mine", { backgroundImageId: "bg1" }), { status: "playing" });
    const member = await server.createMember(cookie);

    expect(await spotlight(member.cookie)).toBeNull();
  });
});

describe("library.view", () => {
  const view = async (as = cookie) =>
    (await server.request("/api/library/view", { cookie: as })).json();
  const setView = async (body: object, as = cookie) =>
    server.request("/api/library/view", { body, cookie: as });

  it("starts at six in a row without titles", async () => {
    expect(await view()).toEqual({ view: "grid6", showNames: false, diaryView: "feed" });
  });

  it("keeps each choice without touching the other", async () => {
    await setView({ view: "list" });
    await setView({ showNames: true });

    expect(await view()).toEqual({ view: "list", showNames: true, diaryView: "feed" });
  });

  it("refuses a view that doesn't exist", async () => {
    expect((await setView({ view: "grid9" })).status).toBe(400);
    expect((await setView({ diaryView: "year" })).status).toBe(400);
  });

  it("keeps the diary's view next to the collection's", async () => {
    await setView({ diaryView: "calendar" });

    expect(await view()).toEqual({ view: "grid6", showNames: false, diaryView: "calendar" });
  });

  it("keeps a separate choice for each person", async () => {
    const member = await server.createMember(cookie);
    await setView({ view: "grid5" }, member.cookie);

    expect(await view()).toEqual({ view: "grid6", showNames: false, diaryView: "feed" });
    expect(await view(member.cookie)).toEqual({
      view: "grid5",
      showNames: false,
      diaryView: "feed",
    });
  });
});

describe("two people on one server", () => {
  let gameId: string;
  let otherCookie: string;

  beforeEach(async () => {
    gameId = addGame("Hades");
    await set({ gameId, status: "playing", rating: 9 });
    await server.request("/api/library/note", { body: { gameId, note: "Mine" }, cookie });
    ({ cookie: otherCookie } = await server.createMember(cookie));
  });

  const adminEntry = async () => {
    const response = await server.request(`/api/library/entry?gameId=${gameId}`, { cookie });
    return response.json();
  };

  it("list shows only your own games", async () => {
    expect((await list("", otherCookie)).items).toEqual([]);
  });

  it("counts count only your own games", async () => {
    const response = await server.request("/api/library/counts", { cookie: otherCookie });
    expect(await response.json()).toMatchObject({ all: 0, playing: 0 });
  });

  it("entry shows nothing of someone else's record", async () => {
    const response = await server.request(`/api/library/entry?gameId=${gameId}`, {
      cookie: otherCookie,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it("set makes a separate record and leaves the other one alone", async () => {
    const response = await set({ gameId, status: "want" }, otherCookie);

    expect(await response.json()).toMatchObject({ status: "want", rating: null, note: "" });
    expect(await adminEntry()).toMatchObject({ status: "playing", rating: 9, note: "Mine" });
  });

  it("setNote answers 404 on someone else's record", async () => {
    const response = await server.request("/api/library/note", {
      body: { gameId, note: "Theirs" },
      cookie: otherCookie,
    });

    expect(response.status).toBe(404);
    expect(await adminEntry()).toMatchObject({ note: "Mine" });
  });

  it("remove answers 404 on someone else's record", async () => {
    const response = await server.request("/api/library/remove", {
      body: { gameId },
      cookie: otherCookie,
    });

    expect(response.status).toBe(404);
    expect(await adminEntry()).toMatchObject({ status: "playing" });
  });
});

describe("bulk changes", () => {
  const bulkStatus = async (body: object, as = cookie) =>
    server.request("/api/library/bulk/status", { body, cookie: as });
  const bulkRemove = async (body: object, as = cookie) =>
    server.request("/api/library/bulk/remove", { body, cookie: as });
  const statuses = async () =>
    Object.fromEntries((await list("?sort=name")).items.map(({ name, status }) => [name, status]));

  let ids: Record<string, string>;
  const old = new Date("2026-01-01T00:00:00Z");

  beforeEach(() => {
    ids = {};
    for (const [name, status] of [
      ["Celeste", "unsorted"],
      ["Doom", "unsorted"],
      ["Hades", "unsorted"],
      ["Portal 2", "playing"],
    ] as const) {
      ids[name] = addGame(name);
      addEntry(adminId, ids[name], { status, addedAt: old, updatedAt: old });
    }
  });

  it("gives the chosen games one status in one request", async () => {
    const response = await bulkStatus({
      selection: { ids: [ids.Celeste, ids.Hades] },
      status: "completed",
    });

    expect(await response.json()).toEqual({ changed: 2 });
    expect(await statuses()).toEqual({
      Celeste: "completed",
      Doom: "unsorted",
      Hades: "completed",
      "Portal 2": "playing",
    });
  });

  it("changes every game under a filter, apart from those taken out", async () => {
    const response = await bulkStatus({
      selection: { filter: { status: "unsorted" }, except: [ids.Doom] },
      status: "want",
    });

    expect(await response.json()).toEqual({ changed: 2 });
    expect(await statuses()).toMatchObject({ Celeste: "want", Doom: "unsorted", Hades: "want" });
  });

  it("leaves games that already have the status in their place", async () => {
    await bulkStatus({ selection: { filter: {} }, status: "playing" });

    const portal = server.db
      .select()
      .from(libraryEntry)
      .all()
      .find((row) => row.gameId === ids["Portal 2"]);
    expect(portal?.updatedAt).toEqual(old);
  });

  it("refuses unsorted, an empty choice and more than a thousand games", async () => {
    expect((await bulkStatus({ selection: { ids: [ids.Doom] }, status: "unsorted" })).status).toBe(
      400,
    );
    expect((await bulkStatus({ selection: { ids: [] }, status: "want" })).status).toBe(400);
    const many = Array.from({ length: 1001 }, () => randomUUIDv7());
    expect((await bulkStatus({ selection: { ids: many }, status: "want" })).status).toBe(400);
  });

  it("removes the chosen games", async () => {
    const response = await bulkRemove({ selection: { ids: [ids.Celeste, ids.Doom] } });

    expect(await response.json()).toEqual({ removed: 2 });
    expect(Object.keys(await statuses())).toEqual(["Hades", "Portal 2"]);
  });

  it("touches no one else's games", async () => {
    const { cookie: otherCookie } = await server.createMember(cookie);

    await bulkStatus({ selection: { filter: {} }, status: "dropped" }, otherCookie);
    await bulkRemove({ selection: { ids: [ids.Celeste] } }, otherCookie);

    expect(await statuses()).toMatchObject({ Celeste: "unsorted", "Portal 2": "playing" });
  });
});

let appId = 0;

function addConnection(
  userId: string,
  status: "ok" | "disconnected" = "ok",
  provider: "steam" | "psn" | "xbox" | "epic" = "steam",
) {
  const id = randomUUIDv7();
  server.db
    .insert(connection)
    .values({
      id,
      userId,
      provider,
      externalId: id,
      profileInput: "someone",
      status,
      createdAt: new Date(),
    })
    .run();
  return id;
}

function addHours(connectionId: string, gameId: string, minutes: number, state = "matched") {
  appId += 1;
  server.db
    .insert(importItem)
    .values({
      id: randomUUIDv7(),
      connectionId,
      externalId: String(appId),
      name: "From Steam",
      minutes,
      state: state as "matched",
      gameId,
    })
    .run();
}

describe("sorting by play time", () => {
  it("puts the most played first, and games without hours last", async () => {
    const steam = addConnection(adminId);
    for (const [name, minutes] of [
      ["Celeste", 40],
      ["Hades", 3000],
      ["Never played", 0],
      ["Portal 2", 600],
    ] as const) {
      const gameId = addGame(name);
      addEntry(adminId, gameId);
      addHours(steam, gameId, minutes);
    }
    addEntry(adminId, addGame("Added by hand"));

    const order = await names("?sort=playtime");
    expect(order.slice(0, 3)).toEqual(["Hades", "Portal 2", "Celeste"]);
    expect(order.slice(3).sort()).toEqual(["Added by hand", "Never played"]);

    // The same order under a filter: Celeste and Hades move to Playing.
    const byName = (await list("?sort=name")).items;
    for (const name of ["Celeste", "Hades"]) {
      const gameId = byName.find((item) => item.name === name)?.gameId;
      await set({ gameId, status: "playing" });
    }
    expect(await names("?sort=playtime&status=playing")).toEqual(["Hades", "Celeste"]);
  });

  it("adds up the hours of every account, and leaves out what was removed", async () => {
    const before = addConnection(adminId, "disconnected");
    const now = addConnection(adminId);
    const both = addGame("Both accounts");
    const one = addGame("One account");
    for (const gameId of [both, one]) addEntry(adminId, gameId);
    addHours(before, both, 300);
    addHours(now, both, 300);
    addHours(now, one, 500);
    addHours(now, one, 900, "removed");

    expect(await names("?sort=playtime")).toEqual(["Both accounts", "One account"]);
  });

  it("counts only the person's own hours", async () => {
    const { id: otherId } = await server.createMember(cookie);
    const mine = addGame("Mine");
    const theirs = addGame("Theirs");
    for (const gameId of [mine, theirs]) addEntry(adminId, gameId);
    addHours(addConnection(adminId), mine, 60);
    addHours(addConnection(otherId), theirs, 6000);

    expect(await names("?sort=playtime")).toEqual(["Mine", "Theirs"]);
  });

  it("pages through 250 games without repeating or losing one", async () => {
    const steam = addConnection(adminId);
    for (let index = 0; index < 250; index += 1) {
      const gameId = addGame(`Game ${String(index)}`);
      addEntry(adminId, gameId);
      // Many share their hours, every tenth was never played and every seventh has no import.
      if (index % 7 !== 0) addHours(steam, gameId, (index % 10) * 60);
    }

    const seen: string[] = [];
    const minutes: (number | null)[] = [];
    let cursor: string | null = null;
    do {
      const query = `?sort=playtime${cursor === null ? "" : `&cursor=${cursor}`}`;
      const page = await list(query);
      seen.push(...page.items.map(({ gameId }) => gameId));
      minutes.push(...page.items.map((item) => item.minutes));
      cursor = page.nextCursor;
    } while (cursor !== null);

    expect(seen).toHaveLength(250);
    expect(new Set(seen).size).toBe(250);
    // Falling across page boundaries too, with every game without hours at the end.
    const played = minutes.filter((value) => value !== null);
    expect(played).toEqual([...played].sort((a, b) => b - a));
    expect(minutes.slice(played.length).every((value) => value === null)).toBe(true);
  });
});

describe("the services a game came from", () => {
  const servicesOf = async (gameId: string) => {
    const response = await server.request(`/api/library/entry?gameId=${gameId}`, { cookie });
    const entry = (await response.json()) as {
      playtime: { bySource: { provider: string }[] } | null;
    } | null;
    const listed = (await list("")).items.find((item) => item.gameId === gameId);
    return {
      page: (entry?.playtime?.bySource ?? []).map(({ provider }) => provider),
      list: listed?.services,
    };
  };
  const both = (services: string[]) => ({ page: services, list: services });

  it("names every service once, Steam first, for a game never played", async () => {
    const epic = addConnection(adminId, "ok", "epic");
    const steamBefore = addConnection(adminId, "disconnected");
    const steam = addConnection(adminId);
    const gameId = addGame("Bought twice");
    addEntry(adminId, gameId);
    for (const id of [epic, epic, steamBefore, steam]) addHours(id, gameId, 0);

    expect(await servicesOf(gameId)).toEqual(both(["steam", "epic"]));
  });

  it("keeps a service that was disconnected", async () => {
    const gameId = addGame("From before");
    addEntry(adminId, gameId);
    addHours(addConnection(adminId, "disconnected", "xbox"), gameId, 30);

    expect(await servicesOf(gameId)).toEqual(both(["xbox"]));
  });

  it("names none for a game added by hand or taken out", async () => {
    const byHand = addGame("By hand");
    addEntry(adminId, byHand);
    const removed = addGame("Taken out");
    // Listed all the same, so that only the state of the import can hide the service.
    addEntry(adminId, removed);
    addHours(addConnection(adminId), removed, 30, "removed");

    expect(await servicesOf(byHand)).toEqual(both([]));
    expect(await servicesOf(removed)).toEqual(both([]));
  });

  it("leaves out other people's services", async () => {
    const { id: otherId } = await server.createMember(cookie);
    const gameId = addGame("Shared");
    addEntry(adminId, gameId);
    addHours(addConnection(adminId, "ok", "psn"), gameId, 30);
    addHours(addConnection(otherId), gameId, 30);

    expect(await servicesOf(gameId)).toEqual(both(["psn"]));
  });
});

describe("without a session", () => {
  it.each([
    ["GET", "/api/library"],
    ["GET", "/api/library/counts"],
    ["GET", "/api/library/entry?gameId=x"],
    ["POST", "/api/library/set"],
    ["POST", "/api/library/note"],
    ["POST", "/api/library/remove"],
    ["POST", "/api/library/bulk/status"],
    ["POST", "/api/library/bulk/remove"],
  ])("%s %s answers 401", async (method, target) => {
    const response = await server.request(target, { method });
    expect(response.status).toBe(401);
  });
});
