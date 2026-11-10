import { readLimited } from "./igdb-images.js";
import type { Fetch } from "./key-check.js";

const DOWNLOAD_TIMEOUT_MS = 10_000;
// Steam's CDN names an avatar by the hash of the picture, which makes it a version too.
const AVATAR_URL =
  /^https:\/\/avatars\.(?:akamai\.|cloudflare\.|fastly\.)?steamstatic\.com\/([0-9a-f]{40})_full\.jpg$/u;

/** The hash of an avatar address Steam gave, or undefined for anything else. */
export function avatarHash(url: string): string | undefined {
  return AVATAR_URL.exec(url)?.[1];
}

/**
 * Only addresses of Steam's own avatar CDN are fetched, so whatever an answer says can't
 * steer the server to another host. Failures give nothing: the card then shows a letter.
 */
export async function downloadSteamAvatar(fetch: Fetch, url: string): Promise<Buffer | undefined> {
  if (avatarHash(url) === undefined) return undefined;
  try {
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const type = response.headers.get("content-type")?.split(";")[0]?.trim();
    return type === "image/jpeg" ? await readLimited(response) : undefined;
  } catch {
    return undefined;
  }
}
