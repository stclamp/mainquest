import { contract } from "@mainquest/contracts";
import { createORPCClient, onError, ORPCError } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";

export interface ApiContext {
  /** Lets a request finish after the page that sent it has gone. */
  keepalive?: boolean;
}

export type ApiClient = JsonifiedClient<ContractRouterClient<typeof contract, ApiContext>>;

interface ApiClientOptions {
  url: string;
  fetch?: typeof globalThis.fetch;
  /** Called when the server says the session is gone, whichever request found out. */
  onSessionLost?: () => void;
}

export function createApiClient({
  url,
  fetch = globalThis.fetch.bind(globalThis),
  onSessionLost,
}: ApiClientOptions): ApiClient {
  return createORPCClient(
    new OpenAPILink<ApiContext>(contract, {
      url,
      fetch: (request, init, { context }) =>
        fetch(request, context.keepalive ? { ...init, keepalive: true } : init),
      interceptors: [
        onError((error) => {
          if (error instanceof ORPCError && error.code === "UNAUTHORIZED") onSessionLost?.();
        }),
      ],
    }),
  );
}
