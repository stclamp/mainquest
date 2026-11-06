import { FormMessage, Skeleton, TextButton } from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export const isInvalidLink = (error: unknown) =>
  error instanceof ORPCError && error.code === "INVALID_LINK";

interface LinkGateProps {
  queryKey: string[];
  /** The height of the form to come, in skeleton rows. */
  rows: number;
  /** Asks the server whether the link still works. */
  preview: () => Promise<unknown>;
  children: ReactNode;
}

/** Shows a form only for a link that works, so nobody fills one in for nothing. */
export function LinkGate({ queryKey, rows, preview, children }: LinkGateProps) {
  const { t } = useTranslation();
  // Asked once: a repeat that failed on returning to the tab would take the form away,
  // with everything typed into it. The submit gives the final answer anyway.
  const check = useQuery({
    queryKey,
    queryFn: preview,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  if (check.isPending) return <Skeleton rows={rows} />;
  if (check.isSuccess) return children;
  if (isInvalidLink(check.error)) return <FormMessage>{t("link.invalid")}</FormMessage>;
  return (
    <>
      <FormMessage>{t("link.loadFailed")}</FormMessage>
      <TextButton onClick={() => void check.refetch()}>{t("error.retry")}</TextButton>
    </>
  );
}
