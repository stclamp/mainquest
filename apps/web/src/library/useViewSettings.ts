import type { ViewSettings } from "@mainquest/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { useApi } from "../auth/session.js";
import { viewOptions, VIEW_KEY } from "./queries.js";
import { useReportSaveFailed } from "./SaveNotice.js";

const DEFAULT: ViewSettings = { view: "grid6", showNames: false, diaryView: "feed" };

export function useViewSettings() {
  const { api, queryClient } = useApi();
  const reportSaveFailed = useReportSaveFailed();
  const { data = DEFAULT } = useQuery(viewOptions(api));
  // What the server last agreed to: quick changes must not fall back on each other.
  const confirmed = useRef<ViewSettings>(undefined);
  const mutationKey = ["library", "setView"];
  const isLast = () => queryClient.isMutating({ mutationKey }) === 1;

  const change = useMutation({
    mutationKey,
    // One at a time, or the server could end up with an older choice than the screen.
    scope: { id: "library:setView" },
    mutationFn: (next: Partial<ViewSettings>) => api.library.setView(next),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: VIEW_KEY });
      const shown = queryClient.getQueryData<ViewSettings>(VIEW_KEY) ?? DEFAULT;
      confirmed.current ??= shown;
      queryClient.setQueryData<ViewSettings>(VIEW_KEY, { ...shown, ...next });
    },
    onSuccess: (saved) => {
      confirmed.current = saved;
    },
    onError: () => {
      if (isLast()) queryClient.setQueryData(VIEW_KEY, confirmed.current ?? DEFAULT);
      reportSaveFailed();
    },
  });

  return { ...data, change: change.mutate };
}
