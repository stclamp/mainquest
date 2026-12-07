import { contract, imageIdSchema, imageKindSchema } from "@mainquest/contracts";
import {
  buildPendingChanges,
  isBackgroundKnown,
  isCoverKnown,
  isLogoKnown,
  listCoverIds,
} from "@mainquest/db";
import type { Db } from "@mainquest/db";
import { trackChanges } from "@mainquest/domain";
import { OpenAPIGenerator } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { onError, ORPCError } from "@orpc/server";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { Hono } from "hono";
import packageJson from "../package.json" with { type: "json" };
import type { EnvironmentKeys } from "./config.js";
import { createKeyStore } from "./modules/admin/keys.js";
import { adminRouter } from "./modules/admin/router.js";
import { createLimits } from "./modules/auth/limiter.js";
import { authRouter } from "./modules/auth/router.js";
import { createAuthService } from "./modules/auth/service.js";
import { createImageStore, saveAll } from "./modules/catalog/images.js";
import { catalogRouter } from "./modules/catalog/router.js";
import { createCatalog } from "./modules/catalog/service.js";
import { createAvatarStore } from "./modules/connections/avatars.js";
import { createTrophyIconStore } from "./modules/connections/trophy-icons.js";
import { avatarType } from "./providers/avatars.js";
import { createImportRecords } from "./modules/connections/imports.js";
import { connectionsRouter } from "./modules/connections/router.js";
import { createConnections, NIGHTLY_SYNC_TIME } from "./modules/connections/service.js";
import { createJobs } from "./modules/jobs/index.js";
import type { Jobs } from "./modules/jobs/index.js";
import { diaryRouter, playthroughRouter } from "./modules/diary/router.js";
import { createDiary } from "./modules/diary/service.js";
import { libraryRouter } from "./modules/library/router.js";
import { createLibrary } from "./modules/library/service.js";
import { statsRouter } from "./modules/stats/router.js";
import { createStats } from "./modules/stats/service.js";
import { systemRouter } from "./modules/system/router.js";
import type { RequestContext } from "./orpc.js";
import type { Fetch } from "./providers/key-check.js";
import type { Pace } from "./providers/steam.js";
import { securityHeaders } from "./security-headers.js";
import { serveWeb } from "./web.js";
import { IMAGE_FORMATS } from "./providers/igdb-images.js";

const API_PREFIX = "/api";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const router = {
  admin: adminRouter,
  auth: authRouter,
  catalog: catalogRouter,
  connections: connectionsRouter,
  diary: diaryRouter,
  library: libraryRouter,
  stats: statsRouter,
  playthrough: playthroughRouter,
  system: systemRouter,
};

const handler = new OpenAPIHandler<RequestContext>(router, {
  interceptors: [
    onError((error) => {
      // Client errors are part of the contract. Anything else would otherwise
      // reach the caller as a bare 500 and leave no trace on the server.
      if (!(error instanceof ORPCError) || error.status >= 500) {
        console.error(error);
      }
    }),
  ],
});

const openApiGenerator = new OpenAPIGenerator({
  schemaConverters: [new ZodToJsonSchemaConverter()],
});

export interface AppOptions {
  db: Db;
  appSecret: string;
  /** Where people reach the server. Sets the only allowed origin and the cookie's Secure flag. */
  appUrl: string;
  /** Where downloaded pictures are kept, beside the database. */
  dataDir: string;
  /** Folder with the built web app. Left out in development, where Vite serves it. */
  webDir?: string | undefined;
  /** Keys set by the person running the server, which win over anything stored. */
  environmentKeys?: EnvironmentKeys;
  /** How the server reaches outside services. */
  fetch?: Fetch;
  /** Replaced in tests, which shouldn't sit out Valve's, Sony's or IGDB's rate limits. */
  steamPace?: Pace;
  psnPace?: Pace;
  igdbPace?: Pace;
  /** Lowered in tests, so a few sets are enough to use up Sony's day. */
  psnDailyRequests?: number;
  now?: () => Date;
  /** The zone of people whose browser hasn't reported one yet. */
  serverTimeZone?: string;
}

export interface Server {
  app: Hono;
  /** Not started: the caller decides when background work may begin. */
  jobs: Jobs;
}

export function createApp(options: AppOptions): Hono {
  return createServer(options).app;
}

export function createServer({
  db,
  appSecret,
  appUrl,
  dataDir,
  webDir,
  environmentKeys = {},
  fetch = globalThis.fetch.bind(globalThis),
  steamPace,
  psnPace,
  igdbPace,
  psnDailyRequests,
  now,
  serverTimeZone,
}: AppOptions): Server {
  const app = new Hono();
  // The play of snapshots kept before hours by day had a table of their own.
  buildPendingChanges(db, trackChanges);
  const auth = createAuthService({ db, secret: appSecret, baseUrl: appUrl });
  const limits = createLimits();
  const keys = createKeyStore({ db, appSecret, environment: environmentKeys });
  const catalog = createCatalog({ db, keys, fetch, igdbPace });
  const imports = createImportRecords(db);
  const diary = createDiary({
    db,
    imports,
    ...(now ? { now } : {}),
    ...(serverTimeZone === undefined ? {} : { serverTimeZone }),
  });
  const library = createLibrary(db, catalog, imports, diary);
  const stats = createStats({
    db,
    ...(serverTimeZone === undefined ? {} : { serverTimeZone }),
  });
  const images = createImageStore({ dataDir, fetch });
  const trophyIcons = createTrophyIconStore(db, dataDir, fetch);
  const jobs = createJobs({ db, secrets: () => keys.secrets(), ...(now ? { now } : {}) });
  const connections = createConnections({
    db,
    keys,
    catalog,
    library,
    jobs,
    avatars: createAvatarStore(dataDir, fetch),
    fetch,
    steamPace,
    psnPace,
    psnDailyRequests,
    ...(now ? { now } : {}),
    ...(serverTimeZone === undefined ? {} : { serverTimeZone }),
  });
  jobs.register("library.sync", (payload, job) => connections.sync(payload, job));
  jobs.register("library.match", (payload, job) => connections.match(payload, job));
  jobs.register("library.achievements", (payload, job) =>
    connections.loadAchievements(payload, job),
  );
  jobs.register("library.covers", ({ userId }, job) =>
    saveAll(images, "covers", listCoverIds(db, userId), job.signal),
  );
  jobs.register("library.syncAll", () => {
    connections.syncAll();
    return Promise.resolve();
  });
  jobs.daily("library.syncAll", {}, NIGHTLY_SYNC_TIME);
  const allowedOrigin = new URL(appUrl).origin;

  app.use("*", securityHeaders(appUrl));

  app.get("/healthz", (c) => c.json({ status: "ok" }));

  app.get(`${API_PREFIX}/openapi.json`, async (c) => {
    const document = await openApiGenerator.generate(contract, {
      info: { title: "MainQuest API", version: packageJson.version },
      servers: [{ url: API_PREFIX }],
    });
    return c.json(document);
  });

  // SameSite stops most cross-site writes, but not ones from a sibling subdomain.
  // Only browsers send Origin, so its absence means a client with no cookies to abuse.
  app.use(`${API_PREFIX}/*`, async (c, next) => {
    const origin = c.req.header("origin");
    if (!SAFE_METHODS.has(c.req.method) && origin !== undefined && origin !== allowedOrigin) {
      return c.json({ defined: false, code: "FORBIDDEN", status: 403, message: "Forbidden" }, 403);
    }
    return next();
  });

  // Outside oRPC because it answers with a file. A session is required since the server is
  // invite-only, and only known IDs pass, so this can't serve as an open proxy to the CDN.
  app.get(`${API_PREFIX}/images/:kind/:imageId`, async (c) => {
    const responseHeaders = new Headers();
    const session = await auth.getSession(c.req.raw.headers, responseHeaders);
    if (!session) return c.json({ code: "UNAUTHORIZED", status: 401 }, 401);

    const kind = imageKindSchema.safeParse(c.req.param("kind"));
    const imageId = imageIdSchema.safeParse(c.req.param("imageId"));
    if (!kind.success || !imageId.success) return c.notFound();

    const isKnown = { covers: isCoverKnown, backgrounds: isBackgroundKnown, logos: isLogoKnown };
    const allowed = isKnown[kind.data](db, imageId.data);
    const bytes = allowed ? await images.read(kind.data, imageId.data) : undefined;
    if (bytes === undefined) return c.notFound();

    responseHeaders.set("content-type", IMAGE_FORMATS[kind.data].type);
    // A changed picture gets a new ID at IGDB, so the address never needs revalidating.
    responseHeaders.set("cache-control", "private, max-age=31536000, immutable");
    return new Response(new Uint8Array(bytes), { headers: responseHeaders });
  });

  // A file again, and only ever the asker's own connection.
  app.get(`${API_PREFIX}/connections/avatar/:id`, async (c) => {
    const responseHeaders = new Headers();
    const session = await auth.getSession(c.req.raw.headers, responseHeaders);
    if (!session) return c.json({ code: "UNAUTHORIZED", status: 401 }, 401);
    const bytes = await connections.avatar(session.user.id, c.req.param("id"));
    if (bytes === undefined) return c.notFound();
    responseHeaders.set("content-type", avatarType(bytes));
    // The address carries the picture's version, so a new avatar gets a new address.
    responseHeaders.set("cache-control", "private, max-age=31536000, immutable");
    return new Response(new Uint8Array(bytes), { headers: responseHeaders });
  });

  // Shared like the covers: the icon of a known trophy, whoever asks.
  app.get(`${API_PREFIX}/connections/trophy-icon/:key`, async (c) => {
    const responseHeaders = new Headers();
    const session = await auth.getSession(c.req.raw.headers, responseHeaders);
    if (!session) return c.json({ code: "UNAUTHORIZED", status: 401 }, 401);
    const bytes = await trophyIcons.read(c.req.param("key"));
    if (bytes === undefined) return c.notFound();
    responseHeaders.set("content-type", "image/webp");
    // Named by the hash of the service's address, and a changed icon gets a new address there.
    responseHeaders.set("cache-control", "private, max-age=31536000, immutable");
    return new Response(new Uint8Array(bytes), { headers: responseHeaders });
  });

  app.all(`${API_PREFIX}/*`, async (c) => {
    const responseHeaders = new Headers();
    const { matched, response } = await handler.handle(c.req.raw, {
      prefix: API_PREFIX,
      context: {
        db,
        auth,
        limits,
        keys,
        catalog,
        connections,
        library,
        diary,
        stats,
        jobs,
        appUrl,
        fetch,
        now: now ?? (() => new Date()),
        requestHeaders: c.req.raw.headers,
        responseHeaders,
      },
    });
    if (!matched) return c.notFound();

    for (const cookie of responseHeaders.getSetCookie()) {
      response.headers.append("set-cookie", cookie);
    }
    return c.newResponse(response.body, response);
  });

  if (webDir !== undefined) {
    serveWeb(app, webDir);
  }

  return { app, jobs };
}
