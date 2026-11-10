import type { ComponentProps, ReactNode } from "react";
import styles from "./PageContent.module.css";

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className={styles.title}>{children}</h1>;
}

export function MutedText({ children }: { children: ReactNode }) {
  return <p className={styles.muted}>{children}</p>;
}

/** Equal actions side by side, none of them the main one. */
export function ActionRow({ children }: { children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}

export function TextLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.action} />;
}

export function TextButton(props: ComponentProps<"button">) {
  return <button type="button" {...props} className={styles.action} />;
}

export function SectionTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} className={styles.sectionTitle}>
      {children}
    </h2>
  );
}

export function SmallText({ children }: { children: ReactNode }) {
  return <p className={styles.small}>{children}</p>;
}
