import type { ComponentProps } from "react";
import styles from "./BottomNav.module.css";

/** Shown only on a phone. */
export function BottomNav(props: ComponentProps<"nav">) {
  return <nav {...props} className={styles.nav} />;
}

export function BottomNavLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.item} />;
}

export function BottomNavButton(props: ComponentProps<"button">) {
  return <button type="button" {...props} className={styles.item} />;
}
