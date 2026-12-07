import type { ComponentProps, ReactNode } from "react";
import styles from "./Stats.module.css";

export function StatsPage({ children }: { children: ReactNode }) {
  return <div className={styles.page}>{children}</div>;
}

/** The sentence of totals, its numbers set large. */
export function StatsPhrase({ children }: { children: ReactNode }) {
  return <p className={styles.phrase}>{children}</p>;
}

/** A number the screen is about. */
export function StatsFigure({ children }: { children: ReactNode }) {
  return (
    <span className={styles.figure} data-figure="">
      {children}
    </span>
  );
}

/** A line explaining where the numbers come from. */
export function StatsNote({ children }: { children: ReactNode }) {
  return <p className={styles.note}>{children}</p>;
}

interface StatsSectionProps {
  id: string;
  title: string;
  /** A rule above it, between blocks that stand apart. */
  ruled?: boolean;
  children: ReactNode;
}

export function StatsSection({ id, title, ruled = false, children }: StatsSectionProps) {
  return (
    <section
      aria-labelledby={id}
      className={ruled ? [styles.section, styles.ruled].join(" ") : styles.section}
    >
      <h2 id={id} className={styles.sectionTitle}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Two blocks side by side, one under the other on a phone. */
export function StatsColumns({ children }: { children: ReactNode }) {
  return <div className={[styles.columns, styles.ruled].join(" ")}>{children}</div>;
}

export function StatsColumn({ children }: { children: ReactNode }) {
  return <div className={styles.column}>{children}</div>;
}

/**
 * Shades of grey for the parts of a whole, lightest first: colour here would mean nothing. The
 * fifth is the darkest, kept for what is left; the sixth sits between the fourth and it.
 */
const SHADES = 6;

interface ShareBarProps {
  /** Every part with its number, for those who cannot see the bar. */
  label: string;
  parts: number[];
  /** The shade of each part; by default they go in order. */
  shades?: number[];
}

export function ShareBar({ label, parts, shades }: ShareBarProps) {
  return (
    <div role="img" aria-label={label} className={styles.shareBar}>
      {parts.map((value, index) => (
        <span
          key={index}
          className={styles.share}
          data-shade={(shades?.[index] ?? index) % SHADES}
          style={{ flexGrow: value }}
        />
      ))}
    </div>
  );
}

export function ShareLegend({ children }: { children: ReactNode }) {
  return <div className={styles.legend}>{children}</div>;
}

interface ShareLegendLinkProps extends ComponentProps<"a"> {
  shade: number;
  count: number | string;
}

export function ShareLegendLink({ shade, count, children, ...props }: ShareLegendLinkProps) {
  return (
    <a {...props} className={styles.legendLink}>
      <span aria-hidden="true" className={styles.swatch} data-shade={shade % SHADES} />
      {children}
      <span className={styles.count}>{count}</span>
    </a>
  );
}

interface ShareKeyProps {
  shade: number;
  label: string;
  /** Hours and share, under the label. */
  value: string;
}

/** A part of a whole named under its bar, as plain text. */
export function ShareKey({ shade, label, value }: ShareKeyProps) {
  return (
    <div className={styles.shareKey}>
      <dt className={styles.shareKeyLabel}>
        <span aria-hidden="true" className={styles.swatch} data-shade={shade % SHADES} />
        <span className={styles.labelText}>{label}</span>
      </dt>
      <dd className={styles.shareKeyValue}>{value}</dd>
    </div>
  );
}

export function ShareKeys({ children }: { children: ReactNode }) {
  return <dl className={styles.shareKeys}>{children}</dl>;
}

interface MiniCoverProps {
  src: string | null;
  /** Empty when a caption next to it already names the game. */
  name: string;
  size?: "small" | "medium";
}

export function MiniCover({ src, name, size = "small" }: MiniCoverProps) {
  const className = [styles.miniCover, size === "medium" ? styles.medium : ""].join(" ");
  return src === null ? (
    <span className={className} role={name ? "img" : undefined} aria-label={name || undefined} />
  ) : (
    <img className={className} src={src} alt={name} title={name || undefined} loading="lazy" />
  );
}

/** A thin bar of how much, against the largest in its list. */
export function Meter({ fraction }: { fraction: number }) {
  return (
    <span className={styles.meter} aria-hidden="true">
      <span
        className={styles.meterFill}
        style={{ width: `${String(Math.max(0, Math.min(1, fraction)) * 100)}%` }}
      />
    </span>
  );
}

// —— Years ——

interface YearsTableProps {
  labels: { year: string; hours: string; completed: string; platinums: string };
  children: ReactNode;
}

export function YearsTable({ labels, children }: YearsTableProps) {
  return (
    <table className={styles.years}>
      <colgroup>
        <col className={styles.yearCol} />
        <col />
        <col className={styles.completedCol} />
        <col className={styles.platinumCol} />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">{labels.year}</th>
          <th scope="col">{labels.hours}</th>
          <th scope="col">{labels.completed}</th>
          <th scope="col" className={styles.end}>
            {labels.platinums}
          </th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

interface YearsRowProps {
  year: ReactNode;
  /** Empty when the year has no hours by day. */
  hours: { text: string; fraction: number } | null;
  noHours: string;
  completed: ReactNode;
  platinums: string;
}

export function YearsRow({ year, hours, noHours, completed, platinums }: YearsRowProps) {
  return (
    <tr>
      <th scope="row" className={styles.yearCell}>
        {year}
      </th>
      <td>
        {hours === null ? (
          <span className={styles.noData}>{noHours}</span>
        ) : (
          <span className={styles.hours}>
            <Meter fraction={hours.fraction} />
            <span className={styles.value}>{hours.text}</span>
          </span>
        )}
      </td>
      <td>{completed}</td>
      <td className={[styles.value, styles.end].join(" ")}>{platinums}</td>
    </tr>
  );
}

export function YearLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.yearLink} />;
}

interface CoverRunProps {
  count?: string | undefined;
  covers: { key: string; src: string | null; name: string }[];
  more: string | null;
}

/** A count and a row of small covers, with how many more there are. */
export function CoverRun({ count, covers, more }: CoverRunProps) {
  return (
    <span className={styles.coverRun}>
      {count === undefined ? null : <span className={styles.runCount}>{count}</span>}
      {covers.map(({ key, src, name }) => (
        <MiniCover key={key} src={src} name={name} />
      ))}
      {more === null ? null : <span className={styles.more}>{more}</span>}
    </span>
  );
}

/** The table of years as a list of links, on a phone. */
export function YearCards({ children }: { children: ReactNode }) {
  return <ul className={styles.yearCards}>{children}</ul>;
}

interface YearCardLinkProps extends ComponentProps<"a"> {
  year: string;
  summary: string;
  covers: ReactNode;
}

export function YearCardLink({ year, summary, covers, ...props }: YearCardLinkProps) {
  return (
    <li>
      <a {...props} className={styles.yearCard}>
        <span className={styles.cardYear}>{year}</span>
        <span className={styles.cardBody}>
          <span className={styles.cardSummary}>{summary}</span>
          {covers}
        </span>
        <svg
          className={styles.chevron}
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
      </a>
    </li>
  );
}

/** What only one of the two layouts shows. */
export function WideOnly({ children }: { children: ReactNode }) {
  return <div className={styles.wideOnly}>{children}</div>;
}

export function NarrowOnly({ children }: { children: ReactNode }) {
  return <div className={styles.narrowOnly}>{children}</div>;
}

// —— Lists ——

export function RankList({ start, children }: { start?: number; children: ReactNode }) {
  return (
    <ol className={styles.rankList} start={start}>
      {children}
    </ol>
  );
}

interface RankRowProps {
  rank: number;
  cover: string | null;
  name: ReactNode;
  value: string;
  fraction: number;
  /** Shown on a wide screen only, to keep a phone's list short. */
  wideOnly?: boolean;
}

export function RankRow({ rank, cover, name, value, fraction, wideOnly = false }: RankRowProps) {
  return (
    <li className={wideOnly ? [styles.rankRow, styles.wideRow].join(" ") : styles.rankRow}>
      <span className={styles.rank}>{rank}</span>
      <span className={styles.rankCover}>
        <MiniCover src={cover} name="" size="medium" />
      </span>
      <span className={styles.rankName}>{name}</span>
      <span className={styles.value}>{value}</span>
      <span className={styles.rankMeter}>
        <Meter fraction={fraction} />
      </span>
    </li>
  );
}

export function RankNameLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.nameLink} />;
}

export function MeterRows({ children }: { children: ReactNode }) {
  return <ul className={styles.meterRows}>{children}</ul>;
}

interface MeterRowProps {
  /** A mark before the label; empty keeps its place without one. */
  icon?: ReactNode;
  label: string;
  value: string;
  share: string;
  fraction: number;
}

export function MeterRow({ icon, label, value, share, fraction }: MeterRowProps) {
  return (
    <li className={styles.meterRow}>
      <span className={styles.meterLabel}>
        {icon === undefined ? null : <span className={styles.iconSlot}>{icon}</span>}
        <span className={styles.labelText}>{label}</span>
      </span>
      <Meter fraction={fraction} />
      <span className={[styles.value, styles.end].join(" ")}>{value}</span>
      <span className={styles.shareText}>{share}</span>
    </li>
  );
}

// —— States ——

interface BlockFailedProps {
  message: string;
  retry: string;
  onRetry: () => void;
}

/** One block that did not load, the rest of the screen in place. */
export function BlockFailed({ message, retry, onRetry }: BlockFailedProps) {
  return (
    <div className={styles.failed}>
      <p className={styles.failedText}>{message}</p>
      <button type="button" className={styles.retry} onClick={onRetry}>
        {retry}
      </button>
    </div>
  );
}

/** The one main action of an empty screen, which leads to another page. */
export function MainLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.mainLink} />;
}

export function StatsEmpty({ children }: { children: ReactNode }) {
  return <div className={styles.empty}>{children}</div>;
}

/** The overview's layout, grey, while it loads. */
export function StatsSkeleton() {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      <span className={styles.skeletonPhrase} />
      <span className={styles.skeletonBar} />
      {Array.from({ length: 4 }, (_, index) => (
        <span key={`year${String(index)}`} className={styles.skeletonRow} />
      ))}
      {Array.from({ length: 8 }, (_, index) => (
        <span key={`top${String(index)}`} className={styles.skeletonRow} />
      ))}
    </div>
  );
}
