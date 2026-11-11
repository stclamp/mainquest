import { createHash } from "node:crypto";
import sharp from "sharp";
import { createSlots, MAX_DOWNLOADS, readLimited } from "./igdb-images.js";
import type { Fetch } from "./key-check.js";

const DOWNLOAD_TIMEOUT_MS = 10_000;
// Sony's icons are 512 px and about 290 KB each; a list of fifty would weigh 14 MB on a phone.
export const ICON_SIZE = 96;
// Sony serves trophy icons from its file host, with no token; only that host and Steam's are
// ever fetched.
// Some icons named `.png` come as JPEG (seen 2026-11-11 on "Vampire Survivors").
const TYPES = ["image/png", "image/jpeg"];
const TROPHY_ICON = /^https:\/\/psnobj\.prod\.dl\.playstation\.net\/psnobj\/[\w/.-]+\.png$/u;
// Steam's achievement icons are JPEGs of 64 or 256 px on its community file host, also without a key.
const STEAM_ICON =
  /^https:\/\/shared\.akamai\.steamstatic\.com\/community_assets\/images\/apps\/\d+\/\w+\.(?:jpg|png)$/u;

/** The name an icon is stored and served by, or undefined for an address of anywhere else. */
export function trophyIconKey(url: string): string | undefined {
  if (!TROPHY_ICON.test(url) && !STEAM_ICON.test(url)) return undefined;
  return createHash("sha256").update(url).digest("hex").slice(0, 32);
}

/** Downloads an icon and shrinks it to a small WebP; anything amiss gives nothing. */
export function createTrophyIconFetcher(fetch: Fetch) {
  const slot = createSlots(MAX_DOWNLOADS);

  return (url: string): Promise<Buffer | undefined> =>
    slot(async () => {
      if (trophyIconKey(url) === undefined) return undefined;
      try {
        const response = await fetch(url, {
          redirect: "error",
          signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        });
        if (!response.ok) return undefined;
        const type = response.headers.get("content-type")?.split(";")[0]?.trim();
        if (type === undefined || !TYPES.includes(type)) return undefined;
        const bytes = await readLimited(response);
        if (bytes === undefined) return undefined;
        return await sharp(bytes)
          // Some of Steam's are smaller than that, and blowing them up would only add bytes.
          .resize(ICON_SIZE, ICON_SIZE, { fit: "cover", withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
      } catch {
        return undefined;
      }
    });
}
