import type { KeyProvider, KeyStatus } from "@mainquest/contracts";
import { deleteSetting, getSetting, setSetting } from "@mainquest/db";
import type { Db } from "@mainquest/db";
import type { EnvironmentKeys } from "../../config.js";
import type { IgdbKeys } from "../../providers/igdb.js";
import { createSettingCipher } from "./secrets.js";

const SETTINGS = {
  igdb: ["igdb_client_id", "igdb_client_secret"],
  steam: ["steam_api_key"],
} as const;

const SETUP_COMPLETED = "setup_completed_at";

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

    /** Every key value the server knows, so that text bound for logs can be cleaned of them. */
    secrets(): string[] {
      const values = [
        environment.igdbClientId,
        environment.igdbClientSecret,
        environment.steamApiKey,
      ];
      for (const name of [...SETTINGS.igdb, ...SETTINGS.steam]) {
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
