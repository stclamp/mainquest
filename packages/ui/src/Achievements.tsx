import { Lock, Xmark } from "iconoir-react";
import { useState } from "react";
import type { KeyboardEvent, ReactNode, Ref } from "react";
import styles from "./Achievements.module.css";

/** Every trophy and achievement of a game, below the description and the note. */
export function AchievementSection({
  id,
  title,
  aside,
  onKeyDown,
  children,
}: {
  id: string;
  title: string;
  /** Beside the title: the sets to switch between, or the count of the only one. */
  aside: ReactNode;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  return (
    <section
      className={styles.section}
      aria-labelledby={`${id}-title`}
      id={id}
      onKeyDown={onKeyDown}
    >
      <div className={styles.head}>
        <h2 id={`${id}-title`} className={styles.title}>
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Anchors that lead to the section from elsewhere on the page. */
export function AchievementAnchor({ id }: { id: string }) {
  return <span id={id} className={styles.anchor} />;
}

export function AchievementCount({ children }: { children: ReactNode }) {
  return <span className={styles.count}>{children}</span>;
}

export function AchievementTabs({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.tabs} role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function AchievementTab({
  pressed,
  count,
  onClick,
  children,
}: {
  pressed: boolean;
  count: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={styles.tab} aria-pressed={pressed} onClick={onClick}>
      {children}
      <span className={styles.tabCount}>{count}</span>
    </button>
  );
}

/** A thin bar; the number it stands for is always written beside it. */
export function ProgressBar({ value }: { value: number }) {
  return (
    <span className={styles.track} aria-hidden="true">
      <span
        className={styles.fill}
        style={{ width: `${String(Math.min(100, Math.max(0, value)))}%` }}
      />
    </span>
  );
}

export function AchievementProgress({ value, children }: { value: number; children: ReactNode }) {
  return (
    <div className={styles.progress}>
      <ProgressBar value={value} />
      <span className={styles.progressText}>{children}</span>
    </div>
  );
}

export function RareList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.rare}>
      <p className={styles.kicker}>{title}</p>
      <div className={styles.rareRow}>{children}</div>
    </div>
  );
}

export function RareItem({
  iconUrl,
  name,
  rate,
  label,
  onClick,
}: {
  iconUrl: string | null;
  name: string;
  rate: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={styles.rareItem} aria-label={label} onClick={onClick}>
      <Icon url={iconUrl} className={styles.icon48} />
      <span className={styles.rareText} aria-hidden="true">
        <span className={styles.rareName}>{name}</span>
        <span className={styles.rareRate}>{rate}</span>
      </span>
    </button>
  );
}

/** Which to show and in what order, side by side above the icons. */
export function AchievementTools({ children }: { children: ReactNode }) {
  return <div className={styles.tools}>{children}</div>;
}

export function AchievementFilters({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.filters} role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function AchievementFilter({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={styles.filter} aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * The icons on the left and the one picked described on the right, its top level with the
 * first row. On a phone the description waits below until an icon is tapped.
 */
export function AchievementLayout({
  tools,
  panel,
  children,
}: {
  tools: ReactNode;
  panel: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.layout}>
      <div className={styles.layoutTools}>{tools}</div>
      <div className={styles.layoutMain}>{children}</div>
      {panel}
    </div>
  );
}

/** An expansion within a set. */
export function AchievementHeading({ name, count }: { name: string; count: string }) {
  return (
    <h3 className={styles.groupHeading}>
      {name} <span className={styles.headingCount}>· {count}</span>
    </h3>
  );
}

export function AchievementGrid({ children }: { children: ReactNode }) {
  return <ul className={styles.grid}>{children}</ul>;
}

function Icon({ url, className }: { url: string | null; className: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (url === null || failed)
    return <span className={`${className ?? ""} ${styles.iconEmpty ?? ""}`} />;
  return (
    <img
      className={className}
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

function LockMark({ size }: { size: number }) {
  return <Lock width={size} height={size} strokeWidth={1.5} aria-hidden="true" />;
}

export interface AchievementTileProps {
  iconUrl: string | null;
  earned: boolean;
  /** A hidden one not yet earned: a lock instead of its icon. */
  concealed: boolean;
  selected: boolean;
  /** What a screen reader says for the whole tile. */
  label: string;
  onSelect: () => void;
  /** Pointer or focus on the tile, so the panel can describe it for as long as it stays. */
  onPreview: (on: boolean) => void;
  ref?: Ref<HTMLButtonElement>;
}

export function AchievementTile({
  iconUrl,
  earned,
  concealed,
  selected,
  label,
  onSelect,
  onPreview,
  ref,
}: AchievementTileProps) {
  return (
    <li className={styles.cell}>
      <button
        ref={ref}
        type="button"
        className={styles.tile}
        data-earned={earned}
        aria-pressed={selected}
        aria-label={label}
        onClick={onSelect}
        onMouseEnter={() => {
          onPreview(true);
        }}
        onMouseLeave={() => {
          onPreview(false);
        }}
        onFocus={() => {
          onPreview(true);
        }}
        onBlur={() => {
          onPreview(false);
        }}
      >
        {concealed ? (
          <span className={styles.tileLock}>
            <LockMark size={18} />
          </span>
        ) : (
          <Icon url={iconUrl} className={styles.tileIcon} />
        )}
      </button>
    </li>
  );
}

export interface AchievementPanelProps {
  label: string;
  iconUrl: string | null;
  concealed: boolean;
  name: string;
  /** The description, or a line on why there is none. */
  detail: string | null;
  note: string | null;
  facts: string | null;
  state: string;
  reveal?:
    { text: string; label: string; onReveal: () => void; ref?: Ref<HTMLButtonElement> } | undefined;
  /** On a phone the panel comes up only once an icon is tapped. */
  open: boolean;
  close: { label: string; onClose: () => void };
}

export function AchievementPanel({
  label,
  iconUrl,
  concealed,
  name,
  detail,
  note,
  facts,
  state,
  reveal,
  open,
  close,
}: AchievementPanelProps) {
  return (
    <aside className={styles.panel} data-open={open} aria-label={label}>
      {concealed ? (
        <span className={`${styles.icon96 ?? ""} ${styles.iconEmpty ?? ""}`}>
          <LockMark size={28} />
        </span>
      ) : (
        <Icon url={iconUrl} className={styles.icon96} />
      )}
      <div className={styles.panelText}>
        <p className={styles.panelName}>{name}</p>
        {reveal ? (
          <button
            ref={reveal.ref}
            type="button"
            className={styles.reveal}
            aria-label={reveal.label}
            onClick={reveal.onReveal}
          >
            {reveal.text}
          </button>
        ) : null}
        {detail === null ? null : <p className={styles.panelDetail}>{detail}</p>}
        {note === null ? null : <p className={styles.panelNote}>{note}</p>}
        {facts === null ? null : <p className={styles.panelFacts}>{facts}</p>}
        <p className={styles.panelState}>{state}</p>
      </div>
      <button
        type="button"
        className={styles.close}
        aria-label={close.label}
        onClick={close.onClose}
      >
        <Xmark width={18} height={18} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </aside>
  );
}

/** Squares of the grid's size, so nothing jumps when the list comes. */
export function AchievementSkeleton({ tiles = 40 }: { tiles?: number }) {
  return (
    <div className={styles.grid} aria-hidden="true">
      {Array.from({ length: tiles }, (_, index) => (
        <span key={index} className={styles.skeletonTile} />
      ))}
    </div>
  );
}

/** Said once by a screen reader when the list arrives or a filter changes, and never seen. */
export function AchievementAnnounce({ children }: { children: ReactNode }) {
  return (
    <p className={styles.spoken} aria-live="polite">
      {children}
    </p>
  );
}
