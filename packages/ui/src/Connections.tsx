import { useState, type ComponentProps, type ReactNode } from "react";
import styles from "./Connections.module.css";

interface ProgressProps {
  label: string;
  value: number;
  max: number;
}

/** A thin line that fills up; the numbers are always written next to it as well. */
export function Progress({ label, value, max }: ProgressProps) {
  const share = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className={styles.progress}
    >
      <div className={styles.progressFill} style={{ width: `${String(share * 100)}%` }} />
    </div>
  );
}

/** The service's own picture of the person, or the first letter of the name until it loads. */
export function ProfilePicture({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  const letter = name.trim().charAt(0).toUpperCase() || "?";

  if (src === null || failed) {
    return (
      <span className={styles.picture} aria-hidden="true">
        {letter}
      </span>
    );
  }
  return (
    <img
      className={styles.picture}
      src={src}
      alt=""
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

/** A profile name beside its picture, cut short rather than wrapped. */
export function ProfileLine({ picture, name }: { picture: ReactNode; name: string }) {
  return (
    <span className={styles.profile}>
      {picture}
      <span className={styles.profileName} title={name}>
        {name}
      </span>
    </span>
  );
}

/** Text over a progress line, for a row of settings or a line above the collection. */
export function ProgressText({ children, progress }: { children: ReactNode; progress: ReactNode }) {
  return (
    <span className={styles.progressText}>
      <span>{children}</span>
      {progress}
    </span>
  );
}

export function ImportLine({ children }: { children: ReactNode }) {
  return <div className={styles.importLine}>{children}</div>;
}

/** A form under the rows of a connection, kept off the last row's line. */
export function BelowRows({ children }: { children: ReactNode }) {
  return <div className={styles.belowRows}>{children}</div>;
}

/** A line about the server or the person's own sign-in, above everything else on the home screen. */
export function ServerNotice({
  label,
  children,
  hide,
}: {
  label: string;
  children: ReactNode;
  hide: ReactNode;
}) {
  return (
    <section aria-label={label} className={styles.notice}>
      <p className={styles.noticeText}>{children}</p>
      {hide}
    </section>
  );
}

interface RecentGamesProps {
  title: string;
  hide: ReactNode;
  more: string | undefined;
  children: ReactNode;
}

export function RecentGames({ title, hide, more, children }: RecentGamesProps) {
  return (
    <section aria-label={title} className={styles.recent}>
      <div className={styles.recentHead}>
        <h2 className={styles.recentTitle}>{title}</h2>
        {hide}
      </div>
      <ul className={styles.recentList}>
        {children}
        {more === undefined ? null : <li className={styles.recentMore}>{more}</li>}
      </ul>
    </section>
  );
}

interface RecentGameProps {
  cover: ReactNode;
  name: ReactNode;
  detail: string;
  action: ReactNode;
}

export function RecentGame({ cover, name, detail, action }: RecentGameProps) {
  return (
    <li className={styles.recentGame}>
      <span className={styles.recentCover}>{cover}</span>
      <span className={styles.recentText}>
        {name}
        <span className={styles.recentDetail}>{detail}</span>
      </span>
      {action}
    </li>
  );
}

/** A small framed button, for an action repeated beside several items. */
export function SmallButton({
  busy = false,
  onClick,
  ...props
}: ComponentProps<"button"> & { busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={styles.smallButton}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
    />
  );
}

export function CoverHours({ children }: { children: ReactNode }) {
  return <span className={styles.hours}>{children}</span>;
}

/** Rows and forms read best at the width of the settings, not of the whole page. */
export function ConnectionsColumn({ children }: { children: ReactNode }) {
  return <div className={styles.column}>{children}</div>;
}

export function ItemList(props: ComponentProps<"ul">) {
  return <ul {...props} className={styles.items} />;
}

interface ItemRowProps extends ComponentProps<"li"> {
  name: string;
  detail: ReactNode;
  actions: ReactNode;
  /** Opens under the row, such as a search for the game. */
  panel?: ReactNode;
}

/** One imported game: its name as the service wrote it, and what can be done with it. */
export function ItemRow({ name, detail, actions, panel, ...props }: ItemRowProps) {
  return (
    <li {...props} className={styles.itemRow}>
      <div className={styles.itemMain}>
        <span className={styles.itemText}>
          <span className={styles.itemName}>{name}</span>
          <span className={styles.itemDetail}>{detail}</span>
        </span>
        <span className={styles.itemActions}>{actions}</span>
      </div>
      {panel}
    </li>
  );
}

/** Holds the place of rows on their way, at the height they will take. */
export function ItemSkeleton({ rows }: { rows: number }) {
  return (
    <div className={styles.itemSkeleton} aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={styles.itemSkeletonRow} />
      ))}
    </div>
  );
}

export function ItemSearch({ children }: { children: ReactNode }) {
  return <div className={styles.itemSearch}>{children}</div>;
}

export function ItemSearchInput(props: ComponentProps<"input">) {
  return <input type="search" {...props} className={styles.itemSearchInput} />;
}

export function ItemPicks(props: ComponentProps<"ul">) {
  return <ul {...props} className={styles.picks} />;
}

interface ItemPickProps extends ComponentProps<"button"> {
  cover: ReactNode;
  name: string;
  year: number | null;
}

/** A game of the catalog to link the imported one to. */
export function ItemPick({ cover, name, year, ...props }: ItemPickProps) {
  return (
    <li>
      <button type="button" {...props} className={styles.pick}>
        <span className={styles.pickCover}>{cover}</span>
        <span className={styles.pickName}>{name}</span>
        {year === null ? null : <span className={styles.pickYear}>{year}</span>}
      </button>
    </li>
  );
}

/** Lines of one value in a row of settings, one under another. */
export function RowLines({ children }: { children: ReactNode }) {
  return <span className={styles.rowLines}>{children}</span>;
}
