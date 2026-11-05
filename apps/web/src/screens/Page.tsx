import { PageTitle } from "@mainquest/ui";
import type { ReactNode } from "react";
import { useTitle } from "./useTitle.js";

interface PageProps {
  title: string;
  /** The home screen is the product itself, so its tab shows only the product name. */
  isHome?: boolean;
  children: ReactNode;
}

export function Page({ title, isHome = false, children }: PageProps) {
  useTitle(isHome ? undefined : title);

  return (
    <>
      <PageTitle>{title}</PageTitle>
      {children}
    </>
  );
}
