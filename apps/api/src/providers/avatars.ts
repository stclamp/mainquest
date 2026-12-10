import { createHash } from "node:crypto";
import { readLimited } from "./igdb-images.js";
import type { Fetch } from "./key-check.js";

const DOWNLOAD_TIMEOUT_MS = 10_000;
// Steam's CDN names an avatar by the hash of the picture, which makes it a version too.
const STEAM_AVATAR =
  /^https:\/\/avatars\.(?:akamai\.|cloudflare\.|fastly\.)?steamstatic\.com\/([0-9a-f]{40})_full\.jpg$/u;
// Sony names its pictures by path, and a new avatar has a new one.
const PSN_AVATAR =
  /^https?:\/\/static-resource\.np\.community\.playstation\.net\/avatar[\w/.-]*\.(?:png|jpg)$/u;
// Xbox's picture comes through its image service, by an opaque address that changes with it.
const XBOX_AVATAR =
  /^https:\/\/images-eds-ssl\.xboxlive\.com\/image\?url=[\w.~%-]+(?:&[\w=&.%-]*)?$/u;
const TYPES = ["image/jpeg", "image/png"];

/**
 * A version of an avatar address a service gave, for a cache-safe link; undefined for an
 * address of anywhere else.
 */
export function avatarVersion(url: string): string | undefined {
  const steam = STEAM_AVATAR.exec(url)?.[1];
  if (steam !== undefined) return steam;
  if (!PSN_AVATAR.test(url) && !XBOX_AVATAR.test(url)) return undefined;
  return createHash("sha256").update(url).digest("hex").slice(0, 16);
}

/** Sony still gives its addresses as plain HTTP, though the same files are served over HTTPS. */
const secure = (url: string) => url.replace(/^http:/u, "https:");

/**
 * Only addresses of the services' own avatar hosts are fetched, so whatever an answer says
 * can't steer the server to another host. Failures give nothing: the card then shows a letter.
 */
export async function downloadAvatar(fetch: Fetch, url: string): Promise<Buffer | undefined> {
  if (avatarVersion(url) === undefined) return undefined;
  try {
    const response = await fetch(secure(url), {
      redirect: "error",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const type = response.headers.get("content-type")?.split(";")[0]?.trim();
    return type !== undefined && TYPES.includes(type) ? await readLimited(response) : undefined;
  } catch {
    return undefined;
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** The type of a stored avatar, told by its first bytes: the file keeps no other record of it. */
export const avatarType = (bytes: Buffer) =>
  bytes.subarray(0, 4).equals(PNG_SIGNATURE) ? "image/png" : "image/jpeg";
