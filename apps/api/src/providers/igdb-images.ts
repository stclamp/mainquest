import type { ImageKind } from "@mainquest/contracts";
import type { Fetch } from "./key-check.js";

const IMAGE_URL = "https://images.igdb.com/igdb/image/upload";
const SIZES: Record<ImageKind, string> = {
  covers: "t_cover_big_2x",
  backgrounds: "t_1080p",
  logos: "t_1080p",
};

/** Logos need their transparency, which a JPEG can't hold. */
export const IMAGE_FORMATS: Record<ImageKind, { extension: string; type: string }> = {
  covers: { extension: "jpg", type: "image/jpeg" },
  backgrounds: { extension: "jpg", type: "image/jpeg" },
  logos: { extension: "png", type: "image/png" },
};
const DOWNLOAD_TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_DOWNLOADS = 4;

export function createSlots(size: number) {
  let free = size;
  const waiting: (() => void)[] = [];

  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (free === 0) await new Promise<void>((resolve) => waiting.push(resolve));
    else free -= 1;
    try {
      return await task();
    } finally {
      // Handing the slot over directly keeps a newcomer from slipping in between.
      const next = waiting.shift();
      if (next === undefined) free += 1;
      else next();
    }
  };
}

/** The declared length can be absent or false, so the bytes themselves are counted. */
export async function readLimited(response: Response): Promise<Buffer | undefined> {
  if (response.body === null) return undefined;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > MAX_BYTES) return undefined;
    chunks.push(chunk);
  }
  return total === 0 ? undefined : Buffer.concat(chunks);
}

/** Pictures come from a CDN, so the limit here is on downloads at once and not on rate. */
export function createIgdbImageFetcher(fetch: Fetch) {
  const slot = createSlots(MAX_DOWNLOADS);

  async function download(kind: ImageKind, imageId: string) {
    // Built here from checked parts, so no request can steer it to another address.
    const { extension, type: expected } = IMAGE_FORMATS[kind];
    const url = `${IMAGE_URL}/${SIZES[kind]}/${imageId}.${extension}`;
    try {
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!response.ok) return undefined;
      const type = response.headers.get("content-type")?.split(";")[0]?.trim();
      return type === expected ? await readLimited(response) : undefined;
    } catch {
      // A slow or unreachable CDN is expected, and a page of covers would repeat it in the log.
      return undefined;
    }
  }

  return (kind: ImageKind, imageId: string) => slot(() => download(kind, imageId));
}
