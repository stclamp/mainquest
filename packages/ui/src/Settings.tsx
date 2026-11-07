import { NavArrowRight } from "iconoir-react";
import type { ComponentProps, ReactNode, Ref } from "react";
import styles from "./Settings.module.css";

interface SettingsLayoutProps {
  navLabel: string;
  nav: ReactNode;
  /** On a phone the list of sections is a screen of its own, and this is that screen. */
  isIndex: boolean;
  contentRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}

/** Sections on the left on a computer, one screen at a time on a phone. */
export function SettingsLayout({
  navLabel,
  nav,
  isIndex,
  contentRef,
  children,
}: SettingsLayoutProps) {
  return (
    <div className={styles.layout} data-index={isIndex || undefined}>
      <nav className={styles.nav} aria-label={navLabel}>
        {nav}
      </nav>
      <div ref={contentRef} className={styles.content}>
        {children}
      </div>
    </div>
  );
}

export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.group}>
      <p className={styles.groupTitle}>{title}</p>
      {children}
    </div>
  );
}

export function SettingsNavLink({ children, ...props }: ComponentProps<"a">) {
  return (
    <a {...props} className={styles.navLink}>
      {children}
      <NavArrowRight aria-hidden="true" className={styles.navArrow} />
    </a>
  );
}

interface SettingsHeadProps {
  title: string;
  /** The way back to the list of sections, shown only on a phone. */
  back?: ReactNode;
  action?: ReactNode;
}

export function SettingsHead({ title, back, action }: SettingsHeadProps) {
  return (
    <div className={styles.head}>
      {back ? <div className={styles.back}>{back}</div> : null}
      <div className={styles.headLine}>
        {/* Focusable so that moving between sections lands here for keyboards and readers. */}
        <h1 className={styles.title} tabIndex={-1} data-screen-title="">
          {title}
        </h1>
        {action}
      </div>
    </div>
  );
}

export function SettingRows(props: ComponentProps<"ul">) {
  return <ul {...props} className={styles.rows} />;
}

interface SettingRowProps {
  label: string;
  value?: string | undefined;
  actions?: ReactNode;
}

export function SettingRow({ label, value, actions }: SettingRowProps) {
  return (
    <li className={styles.row}>
      <span className={styles.label}>{label}</span>
      <span className={styles.value} title={value}>
        {value}
      </span>
      <div className={styles.actions}>{actions}</div>
    </li>
  );
}

interface PersonRowProps {
  /** Left out for an invitation, which has nobody behind it yet. */
  letter?: string | undefined;
  name: string;
  detail: string;
  action?: ReactNode;
}

export function PersonRow({ letter, name, detail, action }: PersonRowProps) {
  return (
    <li className={styles.person}>
      <span className={letter ? styles.avatar : styles.emptyAvatar} aria-hidden="true">
        {letter}
      </span>
      <span className={styles.who}>
        <span className={styles.name} title={name}>
          {name}
        </span>
        <span className={styles.detail} title={detail}>
          {detail}
        </span>
      </span>
      <div className={styles.actions}>{action}</div>
    </li>
  );
}

/** A full-width entry of the list, for what stands in for rows that didn't come. */
export function SettingRowNote({ children }: { children: ReactNode }) {
  return <li className={styles.note}>{children}</li>;
}
