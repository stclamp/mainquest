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

export type YearStats = Awaited<ReturnType<ApiClient["stats"]["year"]>>;

export function yearOptions(api: ApiClient, year: number, language: "en" | "ru") {
  return queryOptions({
    queryKey: ["stats", "year", year, language],
    queryFn: () => api.stats.year({ year, language }),
    retry: false,
  });
}
