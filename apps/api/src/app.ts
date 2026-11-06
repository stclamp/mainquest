import { contract } from "@mainquest/contracts";
import type { Db } from "@mainquest/db";
import { OpenAPIGenerator } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { onError, ORPCError } from "@orpc/server";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { Hono } from "hono";
import packageJson from "../package.json" with { type: "json" };
import type { EnvironmentKeys } from "./config.js";
import { createKeyStore } from "./modules/admin/keys.js";
import { adminRouter } from "./modules/admin/router.js";
import { createSignInLimiter } from "./modules/auth/limiter.js";
import { authRouter } from "./modules/auth/router.js";
import { createAuthService } from "./modules/auth/service.js";
import { systemRouter } from "./modules/system/router.js";
import type { RequestContext } from "./orpc.js";
import type { Fetch } from "./providers/key-check.js";
import { serveWeb } from "./web.js";

const API_PREFIX = "/api";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const router = { admin: adminRouter, auth: authRouter, system: systemRouter };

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
  /** Folder with the built web app. Left out in development, where Vite serves it. */
  webDir?: string | undefined;
  /** Keys set by the person running the server, which win over anything stored. */
  environmentKeys?: EnvironmentKeys;
  /** How the key checks reach outside services. */
  fetch?: Fetch;
}

export function createApp({
  db,
  appSecret,
  appUrl,
  webDir,
  environmentKeys = {},
  fetch = globalThis.fetch.bind(globalThis),
}: AppOptions): Hono {
  const app = new Hono();
  const auth = createAuthService({ db, secret: appSecret, baseUrl: appUrl });
  const limiter = createSignInLimiter();
  const keys = createKeyStore({ db, appSecret, environment: environmentKeys });
  const allowedOrigin = new URL(appUrl).origin;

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

  app.all(`${API_PREFIX}/*`, async (c) => {
    const responseHeaders = new Headers();
    const { matched, response } = await handler.handle(c.req.raw, {
      prefix: API_PREFIX,
      context: {
        db,
        auth,
        limiter,
        keys,
        appUrl,
        fetch,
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

  return app;
}
