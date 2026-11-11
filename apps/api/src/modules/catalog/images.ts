import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ImageKind } from "@mainquest/contracts";
import {
  createIgdbImageFetcher,
  IMAGE_FORMATS,
  MAX_DOWNLOADS,
} from "../../providers/igdb-images.js";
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

  const fileOf = (kind: ImageKind, imageId: string) =>
    path.join(folder, kind, `${imageId}.${IMAGE_FORMATS[kind].extension}`);

  function fetchOnce(kind: ImageKind, imageId: string): Promise<Buffer | undefined> {
    const key = `${kind}/${imageId}`;
    const running = inFlight.get(key);
    if (running !== undefined) return running;

    const until = pausedUntil.get(key);
    if (until !== undefined) {
      if (until > Date.now()) return Promise.resolve(undefined);
      pausedUntil.delete(key);
    }

    const started = downloadOrPause(key, kind, imageId, fileOf(kind, imageId)).finally(() => {
      inFlight.delete(key);
    });
    inFlight.set(key, started);
    return started;
  }

  return {
    /** Answers `undefined` when there is no picture to give, for now or for good. */
    async read(kind: ImageKind, imageId: string): Promise<Buffer | undefined> {
      const stored = await readFile(fileOf(kind, imageId)).catch(() => undefined);
      return stored ?? fetchOnce(kind, imageId);
    },

    /** Downloads the picture ahead of its first showing; one already here costs no read. */
    async save(kind: ImageKind, imageId: string): Promise<void> {
      const isStored = await access(fileOf(kind, imageId)).then(
        () => true,
        () => false,
      );
      if (!isStored) await fetchOnce(kind, imageId);
    },
  };
}

export type ImageStore = ReturnType<typeof createImageStore>;

/**
 * Downloads share their few slots with the pictures on someone's screen. Holding one back
 * lets a page opened meanwhile start at once, rather than behind a whole round of these.
 */
const SAVE_WORKERS = MAX_DOWNLOADS - 1;

/**
 * Saves the pictures in the order given. Stopped early by `signal`, it throws, so that the
 * queue runs it again after the restart instead of counting the rest as done.
 */
export async function saveAll(
  store: Pick<ImageStore, "save">,
  kind: ImageKind,
  imageIds: string[],
  signal: AbortSignal,
): Promise<void> {
  let next = 0;
  async function worker() {
    while (!signal.aborted && next < imageIds.length) {
      const imageId = imageIds[next];
      next += 1;
      if (imageId !== undefined) await store.save(kind, imageId);
    }
  }
  await Promise.all(Array.from({ length: SAVE_WORKERS }, worker));
  signal.throwIfAborted();
}
