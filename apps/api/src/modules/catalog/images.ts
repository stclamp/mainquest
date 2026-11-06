import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ImageKind } from "@mainquest/contracts";
import { createIgdbImageFetcher, IMAGE_FORMATS } from "../../providers/igdb-images.js";
import type { Fetch } from "../../providers/key-check.js";

const FAILURE_PAUSE_MS = 15 * 60 * 1000;

interface ImageStoreOptions {
  dataDir: string;
  fetch: Fetch;
}

export function createImageStore({ dataDir, fetch }: ImageStoreOptions) {
  const folder = path.join(dataDir, "images");
  const inFlight = new Map<string, Promise<Buffer | undefined>>();
  const pausedUntil = new Map<string, number>();
  const fetchImage = createIgdbImageFetcher(fetch);

  async function download(kind: ImageKind, imageId: string, file: string) {
    const bytes = await fetchImage(kind, imageId);
    if (bytes === undefined) return undefined;

    // A rename is all or nothing, so a crash can't leave half a picture to be served forever.
    await mkdir(path.dirname(file), { recursive: true });
    const partial = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(partial, bytes);
      await rename(partial, file);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return bytes;
  }

  async function downloadOrPause(key: string, kind: ImageKind, imageId: string, file: string) {
    const bytes = await download(kind, imageId, file).catch((error: unknown) => {
      // Network failures are handled in the provider, so this is the disk.
      console.error(`Image could not be saved: ${error instanceof Error ? error.name : "unknown"}`);
      return undefined;
    });
    if (bytes === undefined) pausedUntil.set(key, Date.now() + FAILURE_PAUSE_MS);
    return bytes;
  }

  return {
    /** Answers `undefined` when there is no picture to give, for now or for good. */
    async read(kind: ImageKind, imageId: string): Promise<Buffer | undefined> {
      const file = path.join(folder, kind, `${imageId}.${IMAGE_FORMATS[kind].extension}`);
      const stored = await readFile(file).catch(() => undefined);
      if (stored !== undefined) return stored;

      const key = `${kind}/${imageId}`;
      const running = inFlight.get(key);
      if (running !== undefined) return running;

      const until = pausedUntil.get(key);
      if (until !== undefined) {
        if (until > Date.now()) return undefined;
        pausedUntil.delete(key);
      }

      const started = downloadOrPause(key, kind, imageId, file).finally(() => {
        inFlight.delete(key);
      });
      inFlight.set(key, started);
      return started;
    },
  };
}

export type ImageStore = ReturnType<typeof createImageStore>;
