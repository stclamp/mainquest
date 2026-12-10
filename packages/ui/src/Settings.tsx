import { NavArrowDown, NavArrowRight } from "iconoir-react";
import { useEffect, useRef, useState } from "react";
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
  /** Text is cut short with its whole self as a tooltip; anything else lays itself out. */
  value?: ReactNode;
  actions?: ReactNode;
}

export function SettingRow({ label, value, actions }: SettingRowProps) {
  return (
    <li className={styles.row}>
      <span className={styles.label}>{label}</span>
      <span
        className={typeof value === "string" ? styles.value : styles.richValue}
        title={typeof value === "string" ? value : undefined}
      >
        {value}
      </span>
      <div className={styles.actions}>{actions}</div>
    </li>
  );
}

/**
 * A choice made right in a row, with no window: it takes effect as soon as it changes.
 * The row's own label names it, since the list sits where a value would.
 */
export function SettingSelect({ label, ...select }: { label: string } & ComponentProps<"select">) {
  return (
    <span className={styles.selectBox}>
      <select {...select} aria-label={label} className={styles.select} />
      <NavArrowDown aria-hidden="true" className={styles.selectArrow} />
    </span>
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

interface JobRowProps {
  name: string;
  when: string;
  error: string;
  moreLabel: string;
  lessLabel: string;
  action: ReactNode;
  /** Shown under the row, such as a failed retry. */
  message?: ReactNode;
}

/** A failed background job: what and when on top, the error below, cut to three lines. */
export function JobRow({ name, when, error, moreLabel, lessLabel, action, message }: JobRowProps) {
  const text = useRef<HTMLParagraphElement>(null);
  const [isCut, setIsCut] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const element = text.current;
    if (!element || isOpen) return;
    const measure = () => {
      setIsCut(element.scrollHeight > element.clientHeight);
    };
    measure();
    // The same text takes more lines on a narrower screen.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [isOpen]);

  return (
    <li className={styles.job}>
      <div className={styles.jobHead}>
        <span className={styles.name}>{name}</span>
        <span className={styles.detail}>{when}</span>
      </div>
      <p ref={text} className={isOpen ? styles.jobError : styles.jobErrorCut}>
        {error}
      </p>
      {isCut || isOpen ? (
        <button
          type="button"
          className={styles.jobMore}
          aria-expanded={isOpen}
          onClick={() => {
            setIsOpen(!isOpen);
          }}
        >
          {isOpen ? lessLabel : moreLabel}
        </button>
      ) : null}
      <div className={styles.jobAction}>{action}</div>
      {message}
    </li>
  );
}

interface DeviceCodeProps {
  /** Where to type the code, with the link to that page. */
  instruction: ReactNode;
  code: string;
  /** The code letter by letter, for screen readers. */
  codeLabel: string;
  codeRef?: Ref<HTMLSpanElement>;
  /** Buttons beside the code: copy it, open the page. */
  actions: ReactNode;
  status: ReactNode;
  cancel: ReactNode;
}

/**
 * A short code to type on another site, as for signing in to a service: big enough to copy by
 * eye from across the room, in a font where 0 and O differ.
 */
export function DeviceCode({
  instruction,
  code,
  codeLabel,
  codeRef,
  actions,
  status,
  cancel,
}: DeviceCodeProps) {
  return (
    <div className={styles.deviceCode}>
      <p className={[styles.rowText, styles.codeHow].join(" ")}>{instruction}</p>
      <div className={styles.codeLine}>
        {/* Monospace on purpose: in Inter a typed-over 0 and O, or 1 and I, look alike. */}
        <span ref={codeRef} className={styles.code} tabIndex={-1} aria-label={codeLabel}>
          {code}
        </span>
        <div className={styles.codeActions}>{actions}</div>
      </div>
      <div className={styles.codeWait}>
        <span className={styles.rowText}>{status}</span>
        {cancel}
      </div>
    </div>
  );
}

/** Secondary words in a row's value: what an action does, or how it went. Wraps when long. */
export function SettingRowText({ children }: { children: ReactNode }) {
  return <span className={styles.rowText}>{children}</span>;
}

/** Names in a window, each on one line with the whole name as a tooltip, scrolling when many. */
export function NameList({ names }: { names: string[] }) {
  return (
    <ul className={styles.nameList}>
      {names.map((name, index) => (
        <li key={`${String(index)}:${name}`} className={styles.nameItem} title={name}>
          {name}
        </li>
      ))}
    </ul>
  );
}
