import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { findIconUrl } from "@mainquest/db";
import type { Db } from "@mainquest/db";
import { createTrophyIconFetcher } from "../../providers/trophy-icons.js";
import type { Fetch } from "../../providers/key-check.js";

const KEY = /^[0-9a-f]{32}$/u;
const FAILURE_PAUSE_MS = 15 * 60 * 1000;

/**
 * Icons are fetched the first time someone looks at them and kept beside the database: the
 * page's security policy lets no picture in from Sony's or Steam's servers.
 */
export function createTrophyIconStore(db: Db, dataDir: string, fetch: Fetch) {
  const folder = path.join(dataDir, "images", "trophies");
  const download = createTrophyIconFetcher(fetch);
  const inFlight = new Map<string, Promise<Buffer | undefined>>();
  const pausedUntil = new Map<string, number>();
  const fileOf = (key: string) => path.join(folder, `${key}.webp`);

  async function save(key: string, url: string): Promise<Buffer | undefined> {
    const bytes = await download(url);
    if (bytes === undefined) {
      pausedUntil.set(key, Date.now() + FAILURE_PAUSE_MS);
      return undefined;
    }
    // A rename is all or nothing, so a crash can't leave half a picture to be served forever.
    const partial = `${fileOf(key)}.${randomUUID()}.tmp`;
    try {
      await mkdir(folder, { recursive: true });
      await writeFile(partial, bytes);
      await rename(partial, fileOf(key));
    } catch (error) {
      await rm(partial, { force: true });
      console.error(`Icon could not be saved: ${error instanceof Error ? error.name : "unknown"}`);
    }
    return bytes;
  }

  return {
    /** Only icons of known trophies are served, so this can't be used as a proxy to anyone. */
    async read(key: string): Promise<Buffer | undefined> {
      if (!KEY.test(key)) return undefined;
      const stored = await readFile(fileOf(key)).catch(() => undefined);
      if (stored !== undefined) return stored;
      const url = findIconUrl(db, key);
      if (url === undefined) return undefined;
      if ((pausedUntil.get(key) ?? 0) > Date.now()) return undefined;
      const running = inFlight.get(key);
      if (running !== undefined) return running;
      const task = save(key, url).finally(() => inFlight.delete(key));
      inFlight.set(key, task);
      return task;
    },
  };
}

export type TrophyIconStore = ReturnType<typeof createTrophyIconStore>;
