import { createHash } from "node:crypto";
import type { KeyProvider, KeyStatus } from "@mainquest/contracts";
import { deleteSetting, getSetting, setSetting } from "@mainquest/db";
import type { Db } from "@mainquest/db";
import type { EnvironmentKeys } from "../../config.js";
import type { IgdbKeys } from "../../providers/igdb.js";
import { createSettingCipher } from "./secrets.js";

const SETTINGS = {
  igdb: ["igdb_client_id", "igdb_client_secret"],
  steam: ["steam_api_key"],
  psn: ["psn_npsso"],
} as const;

const SETUP_COMPLETED = "setup_completed_at";
// Which NPSSO token the date below is for, by hash: a token in the environment is first seen,
// not saved, so the date is noted when a new one turns up.
const PSN_TOKEN_SEEN = "psn_npsso_seen";
const PSN_TOKEN_SAVED_AT = "psn_npsso_saved_at";
// Set when Sony turns the token down during a sync, until another token takes its place.
const PSN_TOKEN_REFUSED = "psn_npsso_refused";

const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");

interface KeyStoreOptions {
  db: Db;
  appSecret: string;
  environment: EnvironmentKeys;
}

export function createKeyStore({ db, appSecret, environment }: KeyStoreOptions) {
  const cipher = createSettingCipher(appSecret);

  // IGDB needs both values, so half of them in the environment doesn't count.
  const fromEnvironment: Record<KeyProvider, boolean> = {
    igdb: environment.igdbClientId !== undefined && environment.igdbClientSecret !== undefined,
    steam: environment.steamApiKey !== undefined,
    psn: environment.psnNpsso !== undefined,
  };

  function storedStatus(provider: KeyProvider): KeyStatus {
    const names = SETTINGS[provider];
    const stored = names.map((name) => ({ name, value: getSetting(db, name) }));
    if (stored.some(({ value }) => value === undefined)) return "missing";
    try {
      for (const { name, value = "" } of stored) cipher.decrypt(name, value);
      return "stored";
    } catch {
      return "undecryptable";
    }
  }

  function finishSetup(now: Date): void {
    if (getSetting(db, SETUP_COMPLETED) === undefined) {
      setSetting(db, SETUP_COMPLETED, now.toISOString());
    }
  }

  /** An unreadable stored token counts as none, the same as the other keys. */
  function storedPsn(): string | undefined {
    if (environment.psnNpsso !== undefined) return environment.psnNpsso;
    const [name] = SETTINGS.psn;
    const stored = getSetting(db, name);
    if (stored === undefined) return undefined;
    try {
      return cipher.decrypt(name, stored);
    } catch {
      return undefined;
    }
  }

  /**
   * When the PlayStation token in use was first seen, and whether Sony has turned it down.
   * A token not seen before starts a new count of its 60 days and clears an earlier refusal.
   */
  function psnToken(now: Date): { savedAt: Date; refused: boolean } | undefined {
    const token = storedPsn();
    if (token === undefined) return undefined;
    const seen = fingerprint(token);
    if (getSetting(db, PSN_TOKEN_SEEN) !== seen) {
      setSetting(db, PSN_TOKEN_SEEN, seen);
      setSetting(db, PSN_TOKEN_SAVED_AT, now.toISOString());
      deleteSetting(db, PSN_TOKEN_REFUSED);
    }
    const savedAt = new Date(getSetting(db, PSN_TOKEN_SAVED_AT) ?? now.toISOString());
    return { savedAt, refused: getSetting(db, PSN_TOKEN_REFUSED) !== undefined };
  }

  return {
    status: (provider: KeyProvider): KeyStatus =>
      fromEnvironment[provider] ? "environment" : storedStatus(provider),

    isInEnvironment: (provider: KeyProvider): boolean => fromEnvironment[provider],

    /** Unusable stored keys count as none: the catalog then asks for them to be set again. */
    igdb(): IgdbKeys | undefined {
      const { igdbClientId, igdbClientSecret } = environment;
      if (igdbClientId !== undefined && igdbClientSecret !== undefined) {
        return { clientId: igdbClientId, clientSecret: igdbClientSecret };
      }
      const [idName, secretName] = SETTINGS.igdb;
      const storedId = getSetting(db, idName);
      const storedSecret = getSetting(db, secretName);
      if (storedId === undefined || storedSecret === undefined) return undefined;
      try {
        return {
          clientId: cipher.decrypt(idName, storedId),
          clientSecret: cipher.decrypt(secretName, storedSecret),
        };
      } catch {
        return undefined;
      }
    },

    /** An unreadable stored key counts as none, the same as for IGDB. */
    steam(): string | undefined {
      if (environment.steamApiKey !== undefined) return environment.steamApiKey;
      const [name] = SETTINGS.steam;
      const stored = getSetting(db, name);
      if (stored === undefined) return undefined;
      try {
        return cipher.decrypt(name, stored);
      } catch {
        return undefined;
      }
    },

    psn: storedPsn,
    psnToken,

    /**
     * Recorded only while `npsso` is still the token in use: a sync that started with an old
     * one may hear back after the admin saved a new one, which mustn't be taken for refused.
     */
    markPsnRefused(npsso: string, now: Date): void {
      psnToken(now);
      if (getSetting(db, PSN_TOKEN_SEEN) === fingerprint(npsso)) {
        setSetting(db, PSN_TOKEN_REFUSED, now.toISOString());
      }
    },

    /** Every key value the server knows, so that text bound for logs can be cleaned of them. */
    secrets(): string[] {
      const values = [
        environment.igdbClientId,
        environment.igdbClientSecret,
        environment.steamApiKey,
        environment.psnNpsso,
      ];
      for (const name of [...SETTINGS.igdb, ...SETTINGS.steam, ...SETTINGS.psn]) {
        const stored = getSetting(db, name);
        if (stored === undefined) continue;
        try {
          values.push(cipher.decrypt(name, stored));
        } catch {
          // Unreadable here means unreadable to the providers too, so it never reaches a request.
        }
      }
      return values.filter((value): value is string => value !== undefined && value !== "");
    },

    saveIgdb(clientId: string, clientSecret: string): void {
      const [idName, secretName] = SETTINGS.igdb;
      setSetting(db, idName, cipher.encrypt(idName, clientId));
      setSetting(db, secretName, cipher.encrypt(secretName, clientSecret));
    },

    saveSteam(apiKey: string): void {
      const [name] = SETTINGS.steam;
      setSetting(db, name, cipher.encrypt(name, apiKey));
    },

    /** Saving the same token again, once Sony took it, also clears an earlier refusal. */
    savePsn(npsso: string): void {
      const [name] = SETTINGS.psn;
      setSetting(db, name, cipher.encrypt(name, npsso));
      deleteSetting(db, PSN_TOKEN_REFUSED);
    },

    remove(provider: KeyProvider): void {
      for (const name of SETTINGS[provider]) deleteSetting(db, name);
    },

    /**
     * With every key in the environment the wizard has nothing left to ask. That is
     * recorded, or removing one variable later would lock a running server back into
     * setup, with everyone but the admin sent to the sign-in screen.
     */
    isSetupDone(): boolean {
      if (fromEnvironment.igdb && fromEnvironment.steam) finishSetup(new Date());
      return getSetting(db, SETUP_COMPLETED) !== undefined;
    },

    finishSetup,
  };
}

export type KeyStore = ReturnType<typeof createKeyStore>;
