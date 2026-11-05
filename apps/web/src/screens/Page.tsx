import { PageTitle } from "@mainquest/ui";
import { useEffect, type ReactNode } from "react";

const PRODUCT_NAME = "MainQuest";

interface PageProps {
  title: string;
  /** The home screen is the product itself, so its tab shows only the product name. */
  isHome?: boolean;
  children: ReactNode;
}

export function Page({ title, isHome = false, children }: PageProps) {
  useEffect(() => {
    document.title = isHome ? PRODUCT_NAME : `${title} — ${PRODUCT_NAME}`;
  }, [title, isHome]);

  return (
    <>
      <PageTitle>{title}</PageTitle>
      {children}
    </>
  );
}
