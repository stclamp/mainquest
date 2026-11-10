import { useEffect, useRef, type RefObject } from "react";

/** How far ahead of the end the next rows are asked for. */
const LOAD_AHEAD_PX = 1000;

/** Calls `onReach` whenever the marker it returns comes near the screen. */
export function useLoadAhead(onReach: () => void): RefObject<HTMLDivElement | null> {
  const marker = useRef<HTMLDivElement>(null);
  const latest = useRef(onReach);

  useEffect(() => {
    latest.current = onReach;
  });

  useEffect(() => {
    const element = marker.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) latest.current();
      },
      { rootMargin: `0px 0px ${String(LOAD_AHEAD_PX)}px 0px` },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  });

  return marker;
}
