import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { MiniCover } from "./Stats.js";
import styles from "./StatsYear.module.css";

// —— The frame ——

interface YearHeadProps {
  caption: string;
  year: string;
  /** What the year came to, in one line; empty when there is nothing to say. */
  line: string | null;
  /** The game with the most time, beside the title. */
  aside?: ReactNode;
}

/** The title of a year, laid over its frame. */
export function YearHead({ caption, year, line, aside }: YearHeadProps) {
  return (
    <div className={styles.head}>
      <div className={styles.headText}>
        <h1 className={styles.title}>
          <span className={styles.caption}>{caption}</span>{" "}
          <span className={styles.year}>{year}</span>
        </h1>
        {line === null ? null : <p className={styles.line}>{line}</p>}
      </div>
      {aside}
    </div>
  );
}

interface YearAsideLinkProps extends ComponentProps<"a"> {
  cover: string | null;
  caption: string;
  title: string;
}

export function YearAsideLink({ cover, caption, title, ...props }: YearAsideLinkProps) {
  return (
    <a {...props} className={styles.aside}>
      <MiniCover src={cover} name="" size="medium" />
      <span className={styles.asideText}>
        <span>{caption}</span>
        <span className={styles.asideTitle}>{title}</span>
      </span>
    </a>
  );
}

// —— Months ——

interface MonthsHeadProps {
  id: string;
  title: string;
  hint: string;
}

/** A block's heading with a quiet word on what it shows. */
export function SectionHead({ id, title, hint }: MonthsHeadProps) {
  return (
    <div className={styles.sectionHead}>
      <h2 id={id} className={styles.sectionTitle}>
        {title}
      </h2>
      <span className={styles.hint}>{hint}</span>
    </div>
  );
}

export function YearSection({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <section aria-labelledby={labelledBy} className={styles.section}>
      {children}
    </section>
  );
}

/** The bars of hours, read out as one picture. */
export function MonthBars({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="img" aria-label={label} className={styles.bars}>
      {children}
    </div>
  );
}

interface MonthBarProps {
  /** Empty for a month with no hours, or one still to come. */
  bar: {
    value: string;
    /** The number alone, on a phone, where the column is narrow. */
    shortValue: string;
    /** Against the longest month of the year. */
    fraction: number;
    color: string | undefined;
    /** The longest month, whose number stands out. */
    top: boolean;
    /** The month under way, which is not over yet. */
    current: boolean;
  } | null;
}

export function MonthBar({ bar }: MonthBarProps) {
  if (bar === null) return <div className={styles.barCell} />;
  return (
    <div className={styles.barCell}>
      <span className={bar.top ? [styles.barValue, styles.barTop].join(" ") : styles.barValue}>
        <span className={styles.barLong}>{bar.value}</span>
        <span className={styles.barShort}>{bar.shortValue}</span>
      </span>
      <span
        className={bar.current ? [styles.bar, styles.barCurrent].join(" ") : styles.bar}
        style={
          {
            "--bar": String(Math.max(0, Math.min(1, bar.fraction))),
            ...(bar.color ? { "--bar-color": bar.color } : {}),
          } as CSSProperties
        }
      />
    </div>
  );
}

export function MonthColumns({ children }: { children: ReactNode }) {
  return <ol className={styles.columns}>{children}</ol>;
}

interface MonthColumnProps {
  short: string;
  /** One letter, on a phone. */
  letter: string;
  /** The full name, for those who listen. */
  name: string;
  children?: ReactNode;
}

export function MonthColumn({ short, letter, name, children }: MonthColumnProps) {
  return (
    <li className={styles.column}>
      <span className={styles.month}>
        <span aria-hidden="true" className={styles.monthShort}>
          {short}
        </span>
        <span aria-hidden="true" className={styles.monthLetter}>
          {letter}
        </span>
        <span className={styles.hidden}>{name}</span>
      </span>
      {children}
    </li>
  );
}

interface EndCoverLinkProps extends ComponentProps<"a"> {
  cover: string | null;
  caption: string;
  /** A playthrough given up on, shown faint. */
  faint?: boolean;
}

/** A playthrough that ended, or a set made whole: its cover and the day. */
export function EndCoverLink({ cover, caption, faint = false, ...props }: EndCoverLinkProps) {
  return (
    <a {...props} className={faint ? [styles.end, styles.faint].join(" ") : styles.end}>
      {cover === null ? (
        <span className={styles.endCover} />
      ) : (
        <img className={styles.endCover} src={cover} alt="" loading="lazy" />
      )}
      <span className={styles.endCaption}>{caption}</span>
    </a>
  );
}

export function MonthMoreLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.more} />;
}

/** The ends of the year in a row that scrolls sideways, on a phone in place of the columns. */
export function EndStrip({ children }: { children: ReactNode }) {
  return <ol className={styles.strip}>{children}</ol>;
}

export function EndStripItem({ children }: { children: ReactNode }) {
  return <li className={styles.stripItem}>{children}</li>;
}

// —— Lists ——

interface ShowAllButtonProps extends ComponentProps<"button"> {
  expanded: boolean;
}

export function ShowAllButton({ expanded, ...props }: ShowAllButtonProps) {
  return <button type="button" {...props} aria-expanded={expanded} className={styles.showAll} />;
}

export function Highlights({ children }: { children: ReactNode }) {
  return <ul className={styles.highlights}>{children}</ul>;
}

interface HighlightLinkProps extends ComponentProps<"a"> {
  cover: string | null;
  name: string;
  caption: string;
}

export function HighlightLink({ cover, name, caption, ...props }: HighlightLinkProps) {
  return (
    <li>
      <a {...props} className={styles.highlight}>
        <MiniCover src={cover} name="" size="medium" />
        <span className={styles.highlightText}>
          <span className={styles.highlightName} title={name}>
            {name}
          </span>
          <span className={styles.highlightCaption}>{caption}</span>
        </span>
      </a>
    </li>
  );
}

export function EarnedLine({ children }: { children: ReactNode }) {
  return <p className={styles.earned}>{children}</p>;
}

// —— States ——

/** Laid in the frame while the year loads: a plain fill, after the same wait as the rest. */
export function YearFrameSkeleton() {
  return <span className={styles.skeletonFrame} aria-hidden="true" />;
}

/** The year's layout, grey, while it loads: twelve bars and the list. */
export function YearSkeleton() {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      <div className={styles.skeletonBars}>
        {Array.from({ length: 12 }, (_, index) => (
          <span
            key={index}
            className={styles.skeletonBar}
            style={{ height: `${String(40 + ((index * 37) % 100))}px` }}
          />
        ))}
      </div>
      {Array.from({ length: 6 }, (_, index) => (
        <span key={index} className={styles.skeletonRow} />
      ))}
    </div>
  );
}

export function YearEmpty({ children }: { children: ReactNode }) {
  return <div className={styles.empty}>{children}</div>;
}
