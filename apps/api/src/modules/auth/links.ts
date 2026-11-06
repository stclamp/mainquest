import { createHash, randomBytes } from "node:crypto";
import { createAuthLink } from "@mainquest/db";
import type { Db } from "@mainquest/db";

const TOKEN_BYTES = 32;
const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** Only this is stored, so a copy of the database holds no working links. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function issue(
  db: Db,
  link: { kind: "invite" | "reset"; userId?: string; createdBy?: string; lifetimeMs: number },
  appUrl: string,
) {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + link.lifetimeMs);
  createAuthLink(db, {
    kind: link.kind,
    tokenHash: hashToken(token),
    ...(link.userId === undefined ? {} : { userId: link.userId }),
    ...(link.createdBy === undefined ? {} : { createdBy: link.createdBy }),
    createdAt,
    expiresAt,
  });
  return { url: `${appUrl}/${link.kind}/${token}`, expiresAt: expiresAt.toISOString() };
}

export function issueInvite(db: Db, createdBy: string, appUrl: string) {
  return issue(db, { kind: "invite", createdBy, lifetimeMs: INVITE_LIFETIME_MS }, appUrl);
}

/** Left without an author when run from the command line, where nobody is signed in. */
export function issueReset(db: Db, userId: string, appUrl: string, createdBy?: string) {
  return issue(
    db,
    {
      kind: "reset",
      userId,
      ...(createdBy === undefined ? {} : { createdBy }),
      lifetimeMs: RESET_LIFETIME_MS,
    },
    appUrl,
  );
}
