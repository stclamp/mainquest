import type { Fetch } from "./key-check.js";
import { createPacer } from "./pacer.js";
import type { Pace } from "./steam.js";

const APP_DETAILS_URL = "https://store.steampowered.com/api/appdetails";
// The store publishes no limit, so it is asked gently: a page opened for the first time is
// the only thing that asks it.
const MIN_GAP_MS = 1000;

const pace = createPacer(MIN_GAP_MS);

/** Carries a status and no response text, the same as the other providers. */
export class SteamStoreError extends Error {
  constructor(public readonly reason: string) {
    super(`Steam store request failed: ${reason}`);
    this.name = "SteamStoreError";
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

/** The short text is plain, but the store still writes some characters as HTML entities. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (entity, body: string) => {
    if (body.startsWith("#")) {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

// When a game's page has no Russian text the store answers in English instead, so a text
// without a single Cyrillic letter is no translation.
const CYRILLIC = /\p{Script=Cyrillic}/u;

export function createSteamStore(fetch: Fetch, wait: Pace = pace) {
  return {
    /**
     * The short description of an app in Russian, or `null` when the store has no such app
     * or no Russian text for it. Throws `SteamStoreError` when the store can't be reached.
     */
    async russianSummary(appId: string, signal: AbortSignal): Promise<string | null> {
      try {
        await wait(signal);
      } catch {
        throw new SteamStoreError("timeout");
      }
      const url = new URL(APP_DETAILS_URL);
      // A fixed country, so that the answer doesn't depend on where the server stands.
      url.search = new URLSearchParams({
        appids: appId,
        l: "russian",
        filters: "basic",
        cc: "us",
      }).toString();
      let response: Response;
      try {
        response = await fetch(url, { signal });
      } catch {
        throw new SteamStoreError(signal.aborted ? "timeout" : "network");
      }
      if (!response.ok) throw new SteamStoreError(String(response.status));
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new SteamStoreError("invalid response");
      }
      const app = (
        body as Record<string, { success?: boolean; data?: unknown } | undefined> | null
      )?.[appId];
      if (app?.success !== true) return null;
      const text = (app.data as { short_description?: unknown } | undefined)?.short_description;
      if (typeof text !== "string") return null;
      const decoded = decodeEntities(text).trim();
      return CYRILLIC.test(decoded) ? decoded : null;
    },
  };
}

export type SteamStore = ReturnType<typeof createSteamStore>;
