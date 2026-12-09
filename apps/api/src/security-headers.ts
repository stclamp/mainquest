import { secureHeaders } from "hono/secure-headers";
import type { MiddlewareHandler } from "hono";

const SIX_MONTHS_SECONDS = 15_552_000;

/**
 * Everything the app loads comes from its own server, pictures included, so nothing outside
 * needs allowing. React sets `style` props through the DOM, which this policy doesn't restrict.
 */
const CONTENT_SECURITY_POLICY = {
  defaultSrc: ["'none'"],
  baseUri: ["'none'"],
  connectSrc: ["'self'"],
  fontSrc: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
  imgSrc: ["'self'"],
  // Lets the app be installed on a phone; default-src alone would refuse its manifest.
  manifestSrc: ["'self'"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'"],
};

export function securityHeaders(appUrl: string): MiddlewareHandler {
  const isHttps = new URL(appUrl).protocol === "https:";

  return secureHeaders({
    contentSecurityPolicy: CONTENT_SECURITY_POLICY,
    // Browsers ignore these two on plain http, with a console warning on every page.
    crossOriginOpenerPolicy: isHttps,
    originAgentCluster: isHttps,
    // A server on a home domain can't speak for subdomains that may have no certificate.
    strictTransportSecurity: isHttps ? `max-age=${String(SIX_MONTHS_SECONDS)}` : false,
    // Not "no-referrer": that turns Origin into "null" on form posts, which the API refuses.
    referrerPolicy: "same-origin",
    xFrameOptions: "DENY",
    permissionsPolicy: { camera: [], geolocation: [], microphone: [] },
  });
}
