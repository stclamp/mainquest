import { asc } from "drizzle-orm";
import type { Db } from "./client.js";
import { user } from "./schema.js";

export function hasUsers(db: Db): boolean {
  return db.select({ id: user.id }).from(user).limit(1).get() !== undefined;
}

export function listUsers(db: Db) {
  return db
    .select({ id: user.id, name: user.name, email: user.email, role: user.role })
    .from(user)
    .orderBy(asc(user.createdAt))
    .all();
}
