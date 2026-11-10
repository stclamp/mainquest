import { useEffect, useState } from "react";

/** True once `active` has lasted `delayMs`: a quick answer never flashes a placeholder. */
export function useDelayed(active: boolean, delayMs: number): boolean {
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setIsShown(false);
      return;
    }
    const timer = setTimeout(() => {
      setIsShown(true);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [active, delayMs]);
  return isShown;
}
