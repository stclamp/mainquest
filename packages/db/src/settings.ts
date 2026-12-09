import { eq } from "drizzle-orm";
import type { Db } from "./client.js";
import { instanceSetting, userSetting } from "./schema.js";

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

export type UserSetting = Omit<typeof userSetting.$inferSelect, "userId">;

const DEFAULT_USER_SETTING: UserSetting = {
  libraryView: "grid6",
  showNames: false,
  diaryView: "feed",
  timeZone: null,
  language: null,
};

export function getUserSetting(db: Db, userId: string): UserSetting {
  const row = db
    .select({
      libraryView: userSetting.libraryView,
      showNames: userSetting.showNames,
      diaryView: userSetting.diaryView,
      timeZone: userSetting.timeZone,
      language: userSetting.language,
    })
    .from(userSetting)
    .where(eq(userSetting.userId, userId))
    .get();
  return row ?? DEFAULT_USER_SETTING;
}

export function setUserSetting(db: Db, userId: string, change: Partial<UserSetting>): UserSetting {
  const values = { ...getUserSetting(db, userId), ...change };
  db.insert(userSetting)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userSetting.userId, set: values })
    .run();
  return values;
}
