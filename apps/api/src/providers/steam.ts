import { checkKey, type Fetch, type KeyCheck } from "./key-check.js";
import { createPacer } from "./pacer.js";

const SUMMARIES_URL = "https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/";
// The account Valve's own documentation uses as its example.
const PUBLIC_STEAM_ID = "76561197960435530";
const REJECTED = [401, 403];
// Valve allows 100,000 calls a day, a little over one a second.
const MIN_GAP_MS = 1000;

const pace = createPacer(MIN_GAP_MS);

export async function checkSteamKey(apiKey: string, fetch: Fetch): Promise<KeyCheck> {
  await pace();
  const url = new URL(SUMMARIES_URL);
  url.search = new URLSearchParams({ key: apiKey, steamids: PUBLIC_STEAM_ID }).toString();
  return checkKey((signal) => fetch(url, { signal }), REJECTED);
}
