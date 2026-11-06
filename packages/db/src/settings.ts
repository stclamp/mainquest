import { eq } from "drizzle-orm";
import type { Db } from "./client.js";
import { instanceSetting } from "./schema.js";

export function getSetting(db: Db, key: string): string | undefined {
  return db
    .select({ value: instanceSetting.value })
    .from(instanceSetting)
    .where(eq(instanceSetting.key, key))
    .get()?.value;
}

export function setSetting(db: Db, key: string, value: string): void {
  db.insert(instanceSetting)
    .values({ key, value })
    .onConflictDoUpdate({ target: instanceSetting.key, set: { value } })
    .run();
}

export function deleteSetting(db: Db, key: string): void {
  db.delete(instanceSetting).where(eq(instanceSetting.key, key)).run();
}
