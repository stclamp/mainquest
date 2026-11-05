import type { ComponentProps, ReactNode } from "react";
import logoUrl from "./assets/logo.svg";
import styles from "./TopBar.module.css";

export function TopBar({ children }: { children: ReactNode }) {
  return <header className={styles.bar}>{children}</header>;
}

export function Logo({ children, ...props }: ComponentProps<"a">) {
  return (
    <a {...props} className={styles.logo}>
      <img src={logoUrl} alt="" width="11" height="24" />
      {children}
    </a>
  );
}

/** Hidden on a phone, where the bottom menu takes over. */
export function TopBarNav(props: ComponentProps<"nav">) {
  return <nav {...props} className={styles.nav} />;
}

export function TopBarLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.link} />;
}

/** Hidden on a phone, where the bottom menu takes over. */
export function TopBarTools({ children }: { children: ReactNode }) {
  return <div className={styles.tools}>{children}</div>;
}

export function AvatarButton(props: ComponentProps<"button">) {
  return <button type="button" {...props} className={styles.avatar} />;
}

/** Stands in for an avatar. Decorative: the button around it carries the name. */
export function AvatarLetter({ children }: { children: ReactNode }) {
  return (
    <span className={styles.letter} aria-hidden="true">
      {children}
    </span>
  );
}
