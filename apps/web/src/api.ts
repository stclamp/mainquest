import { contract } from "@mainquest/contracts";
import { createORPCClient } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";

export type ApiClient = JsonifiedClient<ContractRouterClient<typeof contract>>;

interface ApiClientOptions {
  url: string;
  fetch?: typeof globalThis.fetch;
}

export function createApiClient({
  url,
  fetch = globalThis.fetch.bind(globalThis),
}: ApiClientOptions): ApiClient {
  return createORPCClient(
    new OpenAPILink(contract, { url, fetch: (request, init) => fetch(request, init) }),
  );
}
