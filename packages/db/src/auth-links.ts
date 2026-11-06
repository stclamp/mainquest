import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "./client.js";
import { authLink } from "./schema.js";

const TIME_BYTES = 6;
const VERSION_7 = 0x70;
const VARIANT_RFC = 0x80;

/** A UUID v7: sorted by creation time, which Node's own randomUUID is not. */
function newId(now: Date): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(now.getTime(), 0, TIME_BYTES);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | VERSION_7;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | VARIANT_RFC;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

interface NewLink {
  kind: "invite" | "reset";
  tokenHash: string;
  userId?: string;
  createdBy?: string;
  createdAt: Date;
  expiresAt: Date;
}

/** A person has one working reset link at a time, so a new one replaces the last. */
export function createAuthLink(db: Db, link: NewLink): void {
  db.transaction((tx) => {
    if (link.kind === "reset" && link.userId !== undefined) {
      tx.delete(authLink)
        .where(and(eq(authLink.kind, "reset"), eq(authLink.userId, link.userId)))
        .run();
    }
    tx.insert(authLink)
      .values({ ...link, id: newId(link.createdAt) })
      .run();
  });
}

export function findActiveLink(
  db: Db,
  kind: "invite" | "reset",
  tokenHash: string,
  now: Date,
): { id: string; userId: string | null } | undefined {
  return db
    .select({ id: authLink.id, userId: authLink.userId })
    .from(authLink)
    .where(
      and(
        eq(authLink.kind, kind),
        eq(authLink.tokenHash, tokenHash),
        isNull(authLink.usedAt),
        gt(authLink.expiresAt, now),
      ),
    )
    .get();
}

export function markLinkUsed(db: Db, id: string, now: Date): void {
  db.update(authLink).set({ usedAt: now }).where(eq(authLink.id, id)).run();
}

export function listActiveInvites(db: Db, now: Date) {
  return db
    .select({ id: authLink.id, createdAt: authLink.createdAt, expiresAt: authLink.expiresAt })
    .from(authLink)
    .where(and(eq(authLink.kind, "invite"), isNull(authLink.usedAt), gt(authLink.expiresAt, now)))
    .orderBy(asc(authLink.createdAt))
    .all();
}

export function deleteInvite(db: Db, id: string): void {
  db.delete(authLink)
    .where(and(eq(authLink.kind, "invite"), eq(authLink.id, id)))
    .run();
}
