import { Lock } from "iconoir-react";
import { useRef } from "react";
import type { ReactNode } from "react";
import styles from "./Achievements.module.css";

/** The whole list of a game's trophies, below the description and the note. */
export function AchievementSection({
  id,
  title,
  summary,
  children,
}: {
  id: string;
  title: string;
  summary: string | null;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} aria-labelledby={`${id}-title`} id={id}>
      <div className={styles.head}>
        <h2 id={`${id}-title`} className={styles.title}>
          {title}
        </h2>
        {summary === null ? null : <span className={styles.summary}>{summary}</span>}
      </div>
      {children}
    </section>
  );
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

/** A set of a game with several, or an expansion within a set. */
export function AchievementHeading({
  level,
  name,
  count,
  id,
}: {
  level: 3 | 4;
  name: string;
  count: string;
  /** For a link to lead straight to this part of the list. */
  id?: string | undefined;
}) {
  const Tag = level === 3 ? "h3" : "h4";
  return (
    <Tag id={id} className={level === 3 ? styles.setHeading : styles.groupHeading}>
      {name} <span className={styles.headingCount}>· {count}</span>
    </Tag>
  );
}

export function AchievementList({ children }: { children: ReactNode }) {
  return <ul className={styles.list}>{children}</ul>;
}

export interface AchievementRowProps {
  iconUrl: string | null;
  name: string;
  detail: string;
  /** Kind and rarity, such as "bronze" and "49 %". */
  facts: string[];
  earned: boolean;
  /** When it was earned, already in words; null when it wasn't or the date is unknown. */
  earnedOn: string | null;
  /** What a screen reader says for the whole row. */
  label: string;
  /** A hidden trophy not yet earned: its name stays out of sight until asked for. */
  concealed?: { title: string; reveal: string; revealLabel: string; onReveal: () => void };
}

export function AchievementRow({
  iconUrl,
  name,
  detail,
  facts,
  earned,
  earnedOn,
  label,
  concealed,
}: AchievementRowProps) {
  const row = useRef<HTMLLIElement>(null);
  return (
    // Focusable from code only: the reveal button goes once used, and focus stays on its row.
    <li ref={row} className={styles.row} data-earned={earned} tabIndex={-1}>
      {concealed || iconUrl === null ? (
        <span className={styles.iconEmpty} aria-hidden="true">
          {concealed ? <Lock width={18} height={18} strokeWidth={1.5} /> : null}
        </span>
      ) : (
        <img
          className={styles.icon}
          src={iconUrl}
          alt=""
          width={48}
          height={48}
          loading="lazy"
          decoding="async"
        />
      )}
      <div className={styles.text}>
        {/* The row is read as one line, so its parts are not read again one by one. */}
        <span className={styles.spoken}>{label}</span>
        <span aria-hidden="true" className={styles.name}>
          {concealed ? concealed.title : name}
        </span>
        {concealed ? (
          <button
            type="button"
            className={styles.reveal}
            aria-label={concealed.revealLabel}
            onClick={() => {
              concealed.onReveal();
              row.current?.focus();
            }}
          >
            {concealed.reveal}
          </button>
        ) : detail === "" ? null : (
          <span aria-hidden="true" className={styles.detail}>
            {detail}
          </span>
        )}
      </div>
      <div className={styles.facts} aria-hidden="true">
        {facts.length > 0 ? <span>{facts.join(" · ")}</span> : null}
        {earnedOn === null ? null : <span>{earnedOn}</span>}
      </div>
    </li>
  );
}

/** Rows of the list's height, so nothing jumps when the list comes. */
export function AchievementSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={styles.skeletonRow}>
          <span className={styles.iconEmpty} />
          <span className={styles.skeletonText} />
        </div>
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
