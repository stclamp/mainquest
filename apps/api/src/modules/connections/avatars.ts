import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { downloadSteamAvatar } from "../../providers/steam-avatars.js";
import type { Fetch } from "../../providers/key-check.js";

/** Avatars live beside the database, one file per connection, replaced when Steam's changes. */
export function createAvatarStore(dataDir: string, fetch: Fetch) {
  const folder = path.join(dataDir, "avatars");
  const fileOf = (connectionId: string) => path.join(folder, `${connectionId}.jpg`);

  return {
    /** Keeps the previous picture when the new one can't be had. */
    async save(connectionId: string, url: string): Promise<boolean> {
      const bytes = await downloadSteamAvatar(fetch, url);
      if (bytes === undefined) return false;
      await mkdir(folder, { recursive: true });
      // A rename is all or nothing, so a crash can't leave half a picture behind.
      const partial = `${fileOf(connectionId)}.${randomUUID()}.tmp`;
      try {
        await writeFile(partial, bytes);
        await rename(partial, fileOf(connectionId));
      } catch (error) {
        await rm(partial, { force: true });
        throw error;
      }
      return true;
    },

    read: (connectionId: string): Promise<Buffer | undefined> =>
      readFile(fileOf(connectionId)).catch(() => undefined),
  };
}

export type AvatarStore = ReturnType<typeof createAvatarStore>;
