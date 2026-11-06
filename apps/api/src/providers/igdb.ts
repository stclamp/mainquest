import { checkKey, type Fetch, type KeyCheck } from "./key-check.js";
import { createPacer } from "./pacer.js";

const TOKEN_URL = "https://id.twitch.tv/oauth2/token";
// Twitch answers 400 to an unknown client ID. 401 and 403 are refusals in any API.
const REJECTED = [400, 401, 403];
const REQUESTS_PER_SECOND = 4;

const pace = createPacer(1000 / REQUESTS_PER_SECOND);

export interface IgdbKeys {
  clientId: string;
  clientSecret: string;
}

/** IGDB signs in through Twitch, so getting a token proves both values. */
export async function checkIgdbKeys(
  { clientId, clientSecret }: IgdbKeys,
  fetch: Fetch,
): Promise<KeyCheck> {
  await pace();
  return checkKey(
    (signal) =>
      fetch(TOKEN_URL, {
        method: "POST",
        // In the body and not the address, where a secret could end up in a proxy's log.
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "client_credentials",
        }),
        signal,
      }),
    REJECTED,
  );
}
