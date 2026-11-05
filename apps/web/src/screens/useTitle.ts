import { useEffect } from "react";

const PRODUCT_NAME = "MainQuest";

/** The home screen is the product itself, so it passes no title and its tab shows only the name. */
export function useTitle(title?: string): void {
  useEffect(() => {
    document.title = title === undefined ? PRODUCT_NAME : `${title} — ${PRODUCT_NAME}`;
  }, [title]);
}
