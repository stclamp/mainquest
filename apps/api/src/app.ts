import { contract } from "@mainquest/contracts";
import { OpenAPIGenerator } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { onError, ORPCError } from "@orpc/server";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { Hono } from "hono";
import packageJson from "../package.json" with { type: "json" };
import { systemRouter } from "./modules/system/router.js";
import { serveWeb } from "./web.js";

const API_PREFIX = "/api";

const router = { system: systemRouter };

const handler = new OpenAPIHandler(router, {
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
  /** Folder with the built web app. Left out in development, where Vite serves it. */
  webDir?: string | undefined;
}

export function createApp({ webDir }: AppOptions = {}): Hono {
  const app = new Hono();

  app.get("/healthz", (c) => c.json({ status: "ok" }));

  app.get(`${API_PREFIX}/openapi.json`, async (c) => {
    const document = await openApiGenerator.generate(contract, {
      info: { title: "MainQuest API", version: packageJson.version },
      servers: [{ url: API_PREFIX }],
    });
    return c.json(document);
  });

  app.all(`${API_PREFIX}/*`, async (c) => {
    const { matched, response } = await handler.handle(c.req.raw, { prefix: API_PREFIX });
    return matched ? c.newResponse(response.body, response) : c.notFound();
  });

  if (webDir !== undefined) {
    serveWeb(app, webDir);
  }

  return app;
}
