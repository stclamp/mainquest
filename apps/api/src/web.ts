import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

const ASSETS_PATH = "/assets/";

/** Serves the built web app. Register last: it answers every remaining GET. */
export function serveWeb(app: Hono, webDir: string): void {
  app.use("*", async (c, next) => {
    await next();
    if (c.res.ok) {
      // Build output is named after its content, so it never changes under the
      // same name. Everything else must be revalidated, or a browser holding an
      // old page would keep asking for assets that an update removed.
      const immutable = c.req.path.startsWith(ASSETS_PATH);
      c.res.headers.set(
        "Cache-Control",
        immutable ? "public, max-age=31536000, immutable" : "no-cache",
      );
    }
  });

  app.use("*", serveStatic({ root: webDir }));

  // Answering with the page here would hand a tab left open across an update
  // HTML in place of a script, which fails with a misleading syntax error.
  app.get(`${ASSETS_PATH}*`, (c) => c.notFound());

  // Screens are routed in the browser, so a reload on one reaches the server.
  app.get("*", serveStatic({ root: webDir, path: "index.html" }));
}
