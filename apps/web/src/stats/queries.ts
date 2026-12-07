import { queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../api.js";

export type Overview = Awaited<ReturnType<ApiClient["stats"]["overview"]>>;

export function overviewOptions(api: ApiClient, language: "en" | "ru") {
  return queryOptions({
    queryKey: ["stats", "overview", language],
    queryFn: () => api.stats.overview({ language }),
    retry: false,
  });
}
