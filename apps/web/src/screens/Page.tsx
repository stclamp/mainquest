import { HiddenTitle, PageTitle } from "@mainquest/ui";
import type { ReactNode } from "react";
import { useTitle } from "./useTitle.js";

interface PageProps {
  title: string;
  /** The home screen is the product itself, so its tab shows only the product name. */
  isHome?: boolean;
  /** A picture already says where this is, and the heading stays for readers. */
  hideTitle?: boolean;
  children: ReactNode;
}

export function Page({ title, isHome = false, hideTitle = false, children }: PageProps) {
  useTitle(isHome ? undefined : title);

  return (
    <>
      {hideTitle ? <HiddenTitle>{title}</HiddenTitle> : <PageTitle>{title}</PageTitle>}
      {children}
    </>
  );
}
