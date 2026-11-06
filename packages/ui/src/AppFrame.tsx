import type { ReactNode } from "react";
import styles from "./AppFrame.module.css";

/** Page width and gutters, with room left for the fixed bottom menu on a phone. */
export function AppFrame({ children }: { children: ReactNode }) {
  return <div className={styles.frame}>{children}</div>;
}

export function AppMain({ children }: { children: ReactNode }) {
  // Takes focus only from code, when what held it has gone from the screen.
  return (
    <main className={styles.main} tabIndex={-1}>
      {children}
    </main>
  );
}
