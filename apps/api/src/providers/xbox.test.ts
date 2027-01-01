import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createXboxClient,
  XboxNoProfileError,
  XboxRateLimitError,
  XboxSignInError,
  xbox360IconUrl,
} from "./xbox.js";
import type { XboxSession } from "./xbox.js";

const addressOf = (input: string | URL | Request) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const noWait = () => Promise.resolve();

interface Seen {
  url: string;
  init: RequestInit | undefined;
}

/** Microsoft's sign-in and Xbox Live, answering every call to the rest with `api`. */
function microsoft(
  api: (url: string, init: RequestInit | undefined) => Response | Promise<Response>,
  seen: Seen[] = [],
  /** The client's own clock, where a test moves it. */
  now: () => number = () => Date.now(),
): typeof globalThis.fetch {
  let issued = 0;
  return async (input, init) => {
    const url = addressOf(input);
    seen.push({ url, init });
    if (url.includes("oauth20_token.srf")) {
      issued += 1;
      return Response.json({
        access_token: `access-${String(issued)}`,
        refresh_token: `refresh-${String(issued)}`,
        expires_in: 86_400,
      });
    }
    if (url.includes("user.auth.xboxlive.com")) return Response.json({ Token: "user-token" });
    if (url.includes("xsts.auth.xboxlive.com")) {
      return Response.json({
        Token: "xsts-token",
        NotAfter: new Date(now() + 16 * 3600_000).toISOString(),
        DisplayClaims: { xui: [{ uhs: "1234", gtg: "SpareAccount", xid: "1" }] },
      });
    }
    return api(url, init);
  };
}

function memorySession(token = "refresh-0"): XboxSession & { token: string | undefined } {
  return {
    token,
    refreshToken() {
      return this.token;
    },
    saveRefreshToken(value, replaced) {
      if (this.token === replaced) this.token = value;
    },
  };
}

const PROFILE = {
  profileUsers: [
    {
      id: "2533274800000001",
      settings: [
        { id: "Gamertag", value: "Someone1234" },
        { id: "Gamerscore", value: "4210" },
        { id: "GameDisplayPicRaw", value: "https://images-eds-ssl.xboxlive.com/image?url=abc" },
      ],
    },
  ],
};

describe("the Xbox client", () => {
  it("signs in with the refresh token each renewal brings, saving it before going on", async () => {
    const session = memorySession();
    const used: string[] = [];
    let now = Date.parse("2026-12-10T10:00:00Z");
    const fetch = microsoft(
      () => Response.json(PROFILE),
      [],
      () => now,
    );
    const client = createXboxClient(
      (input, init) => {
        if (addressOf(input).includes("oauth20_token.srf")) {
          used.push(new URLSearchParams(init?.body as string).get("refresh_token") ?? "");
          // Saved by then: a crash during the rest of the sign-in can't lose the new token.
        }
        return fetch(input, init);
      },
      session,
      noWait,
      () => now,
    );

    await client.profile("Someone1234");
    expect(session.token).toBe("refresh-1");
    // A day later the access token has run out.
    now += 25 * 3600_000;
    await client.profile("Someone1234");

    expect(used).toEqual(["refresh-0", "refresh-1"]);
    expect(session.token).toBe("refresh-2");
  });

  it("renews once for calls that come together", async () => {
    let renewals = 0;
    const fetch = microsoft(() => Response.json(PROFILE));
    const client = createXboxClient(
      (input, init) => {
        if (addressOf(input).includes("oauth20_token.srf")) renewals += 1;
        return fetch(input, init);
      },
      memorySession(),
      noWait,
    );

    await Promise.all([client.profile("A"), client.profile("B")]);

    expect(renewals).toBe(1);
  });

  it.each([
    ["invalid_grant", "revoked"],
    ["invalid_client", "client_disabled"],
    ["unauthorized_client", "client_disabled"],
  ] as const)("tells %s apart as %s", async (error, kind) => {
    const client = createXboxClient(
      () => Promise.resolve(Response.json({ error }, { status: 400 })),
      memorySession(),
      noWait,
    );

    const refused = await client.profile("Someone").catch((caught: unknown) => caught);

    expect(refused).toBeInstanceOf(XboxSignInError);
    expect((refused as XboxSignInError).kind).toBe(kind);
  });

  it("says when the account has no Xbox profile", async () => {
    const fetch = microsoft(() => new Response(null, { status: 500 }));
    const client = createXboxClient(
      (input, init) =>
        addressOf(input).includes("xsts.auth.xboxlive.com")
          ? Promise.resolve(
              Response.json(
                {
                  Identity: "0",
                  XErr: 2148916233,
                  Message: "",
                  Redirect: "https://start.ui.xboxlive.com/CreateAccount",
                },
                { status: 401 },
              ),
            )
          : fetch(input, init),
      memorySession(),
      noWait,
    );
    const answer = await client.pollCode("device-code");
    expect(answer.state).toBe("signed_in");

    await expect(client.finishSignIn()).rejects.toBeInstanceOf(XboxNoProfileError);
  });

  it("reads the device code and the answers while the admin signs in", async () => {
    const answers = [
      Response.json({ error: "authorization_pending" }, { status: 400 }),
      Response.json({ error: "expired_token" }, { status: 400 }),
    ];
    const client = createXboxClient(
      (input) =>
        Promise.resolve(
          addressOf(input).includes("oauth20_connect.srf")
            ? Response.json({
                user_code: "G85LKMWZ",
                device_code: "secret-device-code",
                verification_uri: "https://www.microsoft.com/link",
                expires_in: 900,
                interval: 5,
              })
            : (answers.shift() ?? new Response(null, { status: 500 })),
        ),
      memorySession(undefined),
      noWait,
      () => Date.parse("2026-12-10T10:00:00Z"),
    );

    const code = await client.requestCode();
    expect(code).toEqual({
      deviceCode: "secret-device-code",
      userCode: "G85LKMWZ",
      verificationUri: "https://www.microsoft.com/link",
      interval: 5,
      expiresAt: new Date("2026-12-10T10:15:00Z"),
    });
    expect(await client.pollCode(code.deviceCode)).toEqual({ state: "pending" });
    expect(await client.pollCode(code.deviceCode)).toEqual({ state: "expired" });
  });

  it("finds a profile and answers nothing for a gamertag nobody has", async () => {
    const client = createXboxClient(
      microsoft((url) =>
        url.includes("gt(Someone1234)")
          ? Response.json(PROFILE)
          : Response.json(
              { code: 28, StatusCode: 404, source: "Profile", description: "No data" },
              { status: 404 },
            ),
      ),
      memorySession(),
      noWait,
    );

    expect(await client.profile("Someone1234")).toEqual({
      xuid: "2533274800000001",
      gamertag: "Someone1234",
      gamerscore: 4210,
      avatarUrl: "https://images-eds-ssl.xboxlive.com/image?url=abc",
    });
    expect(await client.profile("Nobody")).toBeUndefined();
  });

  it("asks for the whole history, past the 1000 titles Microsoft stops at by default", async () => {
    const titles = Array.from({ length: 1678 }, (_, index) => ({
      titleId: String(1_000_000 + index),
      name: `Game ${String(index)}`,
      type: "Game",
      devices: ["XboxOne", "XboxSeries"],
      productId: null,
      titleHistory: { lastTimePlayed: "2026-10-04T18:39:52.8970374Z" },
      achievement: { currentAchievements: 0, currentGamerscore: 0, totalGamerscore: 0 },
    }));
    const seen: Seen[] = [];
    const client = createXboxClient(
      microsoft(
        (url) =>
          Response.json({
            titles:
              new URL(url).searchParams.get("maxItems") === "5000" ? titles : titles.slice(0, 1000),
          }),
        seen,
      ),
      memorySession(),
      noWait,
    );

    const history = await client.titles("2533274800000001");

    expect(history).toHaveLength(1678);
    expect(history[0]).toEqual({
      titleId: "1000000",
      name: "Game 0",
      devices: ["XboxOne", "XboxSeries"],
      productId: null,
      lastPlayedAt: new Date("2026-10-04T18:39:52.897Z"),
      achievements: { currentAchievements: 0, currentGamerscore: 0, totalGamerscore: 0 },
    });
    const call = seen.find(({ url }) => url.includes("titlehub"));
    expect(new Headers(call?.init?.headers).get("authorization")).toBe("XBL3.0 x=1234;xsts-token");
  });

  it("reads minutes played and leaves out the games without any", async () => {
    let body: unknown;
    const client = createXboxClient(
      microsoft((_url, init) => {
        body = JSON.parse(init?.body as string);
        return Response.json({
          statlistscollection: [
            {
              arrangebyfieldid: "2533274800000001",
              stats: [
                { titleid: "2079757188", name: "MinutesPlayed", value: "170" },
                { titleid: "1950263247", name: "MinutesPlayed", value: "" },
                { titleid: "1896582181", name: "MinutesPlayed" },
              ],
            },
          ],
        });
      }),
      memorySession(),
      noWait,
    );

    const minutes = await client.minutesPlayed("2533274800000001", [
      "2079757188",
      "1950263247",
      "1896582181",
    ]);

    expect([...minutes]).toEqual([["2079757188", 170]]);
    expect(body).toEqual({
      arrangebyfield: "xuid",
      xuids: ["2533274800000001"],
      stats: [
        { name: "MinutesPlayed", titleid: "2079757188" },
        { name: "MinutesPlayed", titleid: "1950263247" },
        { name: "MinutesPlayed", titleid: "1896582181" },
      ],
    });
  });

  it("reads the achievements of a current game in the language asked for", async () => {
    const seen: Seen[] = [];
    const client = createXboxClient(
      microsoft(
        () =>
          Response.json({
            achievements: [
              {
                id: "1",
                name: "[ru] Welcome to the Horizon Festival!",
                progressState: "Achieved",
                progression: { requirements: [], timeUnlocked: "2026-05-19T21:44:20.8930000Z" },
                mediaAssets: [
                  {
                    name: "icon",
                    type: "Icon",
                    url: "https://images-eds-ssl.xboxlive.com/image?url=27S1",
                  },
                ],
                isSecret: false,
                description: "[ru] Earn the yellow wristband",
                lockedDescription: "[ru] Earn the yellow wristband",
                rewards: [{ value: "10", type: "Gamerscore", valueType: "Int" }],
                rarity: { currentCategory: "Common", currentPercentage: 62.6 },
              },
              {
                id: "2",
                name: "Secret",
                progressState: "NotStarted",
                progression: { requirements: [], timeUnlocked: "0001-01-01T00:00:00.0000000Z" },
                mediaAssets: [],
                isSecret: true,
                description: "",
                lockedDescription: "Keep playing",
                rewards: [],
              },
            ],
            pagingInfo: { continuationToken: null, totalRecords: 2 },
          }),
        seen,
      ),
      memorySession(),
      noWait,
    );

    const list = await client.achievements(
      "2533274800000001",
      { titleId: "2079757188", devices: ["PC", "XboxSeries"] },
      "ru",
    );

    expect(list).toEqual([
      {
        id: "1",
        name: "[ru] Welcome to the Horizon Festival!",
        detail: "[ru] Earn the yellow wristband",
        hidden: false,
        earned: true,
        earnedAt: new Date("2026-05-19T21:44:20.893Z"),
        rate: 62.6,
        points: 10,
        iconUrl: "https://images-eds-ssl.xboxlive.com/image?url=27S1",
      },
      {
        id: "2",
        name: "Secret",
        detail: "Keep playing",
        hidden: true,
        earned: false,
        earnedAt: null,
        rate: null,
        points: null,
        iconUrl: null,
      },
    ]);
    const call = seen.find(({ url }) => url.includes("achievements.xboxlive.com"));
    const headers = new Headers(call?.init?.headers);
    expect(headers.get("x-xbl-contract-version")).toBe("4");
    expect(headers.get("accept-language")).toBe("ru-RU");
  });

  it("reads Xbox 360 achievements in their older format, with icons built from their numbers", async () => {
    const seen: Seen[] = [];
    const client = createXboxClient(
      microsoft(
        () =>
          Response.json({
            achievements: [
              {
                id: 10,
                titleId: 1297287153,
                name: "The Pooch Pamperer",
                unlocked: true,
                isSecret: false,
                gamerscore: 5,
                imageId: 38,
                description: "You played fetch with the dog.",
                lockedDescription: "Play fetch with your dog.",
                timeUnlocked: "2002-11-15T00:00:00.0000000Z",
                rarity: { currentCategory: "Common", currentPercentage: 65.97 },
              },
              {
                id: 11,
                name: "Hidden",
                unlocked: false,
                isSecret: true,
                gamerscore: 10,
                imageId: 39,
                description: "",
                lockedDescription: "Hidden hint",
                timeUnlocked: "2002-11-15T00:00:00.0000000Z",
              },
            ],
            pagingInfo: { continuationToken: null, totalRecords: 2 },
          }),
        seen,
      ),
      memorySession(),
      noWait,
    );

    const list = await client.achievements(
      "2533274800000001",
      { titleId: "1297287153", devices: ["Xbox360", "XboxOne", "XboxSeries"] },
      "en",
    );

    expect(
      list?.map(({ id, earned, earnedAt, points, iconUrl, detail }) => ({
        id,
        earned,
        earnedAt,
        points,
        iconUrl,
        detail,
      })),
    ).toEqual([
      {
        id: "10",
        earned: true,
        earnedAt: new Date("2002-11-15T00:00:00Z"),
        points: 5,
        iconUrl: "https://image-ssl.xboxlive.com/global/t.4D5307F1/ach/0/26",
        detail: "You played fetch with the dog.",
      },
      {
        id: "11",
        earned: false,
        earnedAt: null,
        points: 10,
        iconUrl: "https://image-ssl.xboxlive.com/global/t.4D5307F1/ach/0/27",
        detail: "Hidden hint",
      },
    ]);
    const call = seen.find(({ url }) => url.includes("achievements.xboxlive.com"));
    expect(call?.url).toContain("/titleachievements?titleId=1297287153");
    expect(new Headers(call?.init?.headers).get("x-xbl-contract-version")).toBe("3");
    expect(xbox360IconUrl("1297287153", 38)).toBe(
      "https://image-ssl.xboxlive.com/global/t.4D5307F1/ach/0/26",
    );
  });

  it("answers nothing for a list Microsoft won't show", async () => {
    const client = createXboxClient(
      microsoft(() => new Response(null, { status: 403 })),
      memorySession(),
      noWait,
    );

    expect(
      await client.achievements("1", { titleId: "1297287153", devices: ["Xbox360"] }, "en"),
    ).toBeUndefined();
  });

  it("passes on how long Microsoft asks to wait", async () => {
    const client = createXboxClient(
      microsoft(() => new Response(null, { status: 429, headers: { "Retry-After": "30" } })),
      memorySession(),
      noWait,
    );

    const refused = await client.profile("Someone").catch((caught: unknown) => caught);

    expect(refused).toBeInstanceOf(XboxRateLimitError);
    expect((refused as XboxRateLimitError).retryAfterMs).toBe(30_000);
  });

  describe("pacing", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("leaves a second between calls to Microsoft, across every client of the server", async () => {
      const calls: number[] = [];
      const fetch = microsoft(() => Response.json(PROFILE));
      const counted: typeof globalThis.fetch = (input, init) => {
        calls.push(Date.now());
        return fetch(input, init);
      };
      const first = createXboxClient(counted, memorySession());
      const second = createXboxClient(counted, memorySession());

      const done = Promise.all([first.profile("A"), second.profile("B")]);
      await vi.runAllTimersAsync();
      await done;

      // Each signs in (token, Xbox Live, XSTS) and asks once.
      expect(calls).toHaveLength(8);
      for (let index = 1; index < calls.length; index += 1) {
        expect((calls[index] ?? 0) - (calls[index - 1] ?? 0)).toBeGreaterThanOrEqual(1000);
      }
    });
  });
});
