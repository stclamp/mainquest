import { contract } from "@mainquest/contracts";
import type { Db } from "@mainquest/db";
import { implement, ORPCError } from "@orpc/server";
import type { Fetch } from "./providers/key-check.js";
import type { KeyStore } from "./modules/admin/keys.js";
import type { Limits } from "./modules/auth/limiter.js";
import type { AuthService } from "./modules/auth/service.js";
import type { Catalog } from "./modules/catalog/service.js";
import type { Connections } from "./modules/connections/service.js";
import type { Data } from "./modules/data/index.js";
import type { Diary } from "./modules/diary/service.js";
import type { Jobs } from "./modules/jobs/index.js";
import type { Library } from "./modules/library/service.js";
import type { Stats } from "./modules/stats/service.js";

export interface RequestContext {
  db: Db;
  auth: AuthService;
  limits: Limits;
  keys: KeyStore;
  catalog: Catalog;
  connections: Connections;
  data: Data;
  library: Library;
  diary: Diary;
  stats: Stats;
  jobs: Jobs;
  appUrl: string;
  /** Replaced in tests, so that they never reach the real services. */
  fetch: Fetch;
  /** The server's clock, which tests set. */
  now: () => Date;
  requestHeaders: Headers;
  responseHeaders: Headers;
}

// Validation runs after the access checks, so that a caller without a session
// gets 401 and learns nothing about what a valid request looks like.
const base = implement(contract)
  .$context<RequestContext>()
  .$config({ initialInputValidationIndex: Number.POSITIVE_INFINITY });

/** Open to anyone. Every use of it has to be a deliberate exception to `signedIn`. */
export const open = base;

export const signedIn = base.use(async ({ context, next }) => {
  const session = await context.auth.getSession(context.requestHeaders, context.responseHeaders);
  if (!session) throw new ORPCError("UNAUTHORIZED");
  return next({ context: { session } });
});

export const adminOnly = signedIn.use(({ context, next }) => {
  if (context.session.user.role !== "admin") throw new ORPCError("FORBIDDEN");
  return next();
});
