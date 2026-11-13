import { Plus } from "iconoir-react";
import { useId, useState } from "react";
import type { ComponentProps, ReactNode, Ref } from "react";
import styles from "./Diary.module.css";

/** The feed's column: narrower than the page, as lines of text read badly across a wide screen. */
export function DiaryColumn({ children }: { children: ReactNode }) {
  return <div className={styles.column}>{children}</div>;
}

export function DiaryHead({ title, action }: { title: ReactNode; action: ReactNode }) {
  return (
    <div className={styles.head}>
      {title}
      {action}
    </div>
  );
}

export function DiaryLead({ children }: { children: ReactNode }) {
  return <p className={styles.lead}>{children}</p>;
}

interface AddButtonProps extends ComponentProps<"button"> {
  /** On a phone only the plus shows, and this stays as its name. */
  label: string;
}

/** Never the main button: the diary asks nobody to write anything. */
export function DiaryAddButton({ label, ref, ...props }: AddButtonProps) {
  return (
    <button type="button" ref={ref} {...props} className={styles.add} aria-label={label}>
      <Plus aria-hidden="true" className={styles.addIcon} />
      <span className={styles.addLabel}>{label}</span>
    </button>
  );
}

export function DiaryDay({
  title,
  total,
  children,
}: {
  title: string;
  total: string | null;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.day} aria-labelledby={id}>
      <div className={styles.dayHead}>
        <h2 id={id} className={styles.dayTitle}>
          {title}
        </h2>
        {total ? <span className={styles.dayTotal}>{total}</span> : null}
      </div>
      <ul className={styles.rows}>{children}</ul>
    </section>
  );
}

interface RowProps {
  /** The game's cover, or nothing for a line about many games. On a game's own page, none. */
  cover?: { src: string | null } | "import" | "many" | undefined;
  /** The game's name as a link; absent on the game's own page. */
  game?: ReactNode;
  what: ReactNode;
  detail?: ReactNode;
  time?: string | undefined;
  /** The details come before the rest: a platform reads before a row of icons. */
  detailFirst?: boolean;
  children?: ReactNode;
}

export function DiaryRow({
  cover,
  game,
  what,
  detail,
  time,
  detailFirst = false,
  children,
}: RowProps) {
  return (
    <li className={cover === undefined ? styles.rowBare : styles.row}>
      {cover === "import" || cover === "many" ? (
        <span className={styles.coverBox} aria-hidden="true">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            {cover === "import" ? (
              <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
            ) : (
              <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
            )}
          </svg>
        </span>
      ) : cover === undefined ? null : (
        <Cover src={cover.src} />
      )}
      <div className={styles.body}>
        <p className={styles.what}>
          {game ? (
            <>
              <span className={styles.game}>{game}</span>
              {" · "}
            </>
          ) : null}
          {what}
        </p>
        {detailFirst && detail ? <p className={styles.detail}>{detail}</p> : null}
        {children}
        {!detailFirst && detail ? <p className={styles.detail}>{detail}</p> : null}
      </div>
      {time ? <span className={styles.time}>{time}</span> : <span />}
    </li>
  );
}

function Cover({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (src === null || failed) return <span className={styles.coverBox} aria-hidden="true" />;
  return (
    <img
      className={styles.cover}
      src={src}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

/** The person's own words, cut to a few lines until asked for in full. */
export function DiaryText({ children, moreLabel }: { children: string; moreLabel: string }) {
  const [full, setFull] = useState(false);
  const long = children.split("\n").length > 6 || children.length > 480;
  return (
    <>
      <p className={full || !long ? styles.text : styles.textCut}>{children}</p>
      {long && !full ? (
        <button
          type="button"
          className={styles.link}
          onClick={() => {
            setFull(true);
          }}
        >
          {moreLabel}
        </button>
      ) : null}
    </>
  );
}

/** The games of a folded line, once asked for. */
export function DiaryGames({ children }: { children: ReactNode }) {
  return <ul className={styles.games}>{children}</ul>;
}

export function DiaryLink(props: ComponentProps<"button">) {
  return <button type="button" {...props} className={styles.link} />;
}

export interface DiaryIcon {
  name: string;
  iconUrl: string | null;
  meta: string;
}

function Icon({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false);
  if (url === null || failed) return <span className={styles.iconEmpty} aria-hidden="true" />;
  return (
    <img
      className={styles.icon}
      src={url}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

/** A day's trophies of one game: a row of icons, or their names on request. */
export function DiaryAchievements({
  items,
  open,
  more,
}: {
  items: DiaryIcon[];
  open: boolean;
  /** Said after the icons that do not fit in one line, as "+12". */
  more: (count: number) => string;
}) {
  const SHOWN = 16;
  if (open) {
    return (
      <ul className={styles.achList}>
        {items.map((item, index) => (
          <li key={index} className={styles.achItem}>
            <Icon url={item.iconUrl} />
            <span>
              <span className={styles.achName}>{item.name}</span>
              <span className={styles.achMeta}>{item.meta}</span>
            </span>
          </li>
        ))}
      </ul>
    );
  }
  const rest = items.length - SHOWN;
  return (
    <ul className={styles.icons}>
      {items.slice(0, SHOWN).map((item, index) => (
        <li key={index} title={item.name}>
          <Icon url={item.iconUrl} />
          <span className={styles.hidden}>{item.name}</span>
        </li>
      ))}
      {rest > 0 ? <li className={styles.iconsMore}>{more(rest)}</li> : null}
    </ul>
  );
}

export function DiarySkeleton({ days = 3, bare = false }: { days?: number; bare?: boolean }) {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      {Array.from({ length: days }, (_, day) => (
        <div key={day} className={styles.skeletonDay}>
          <span className={styles.skeletonHead} />
          {[0, 1].map((row) => (
            <span key={row} className={bare ? styles.skeletonRowBare : styles.skeletonRow}>
              {bare ? null : <span className={styles.skeletonCover} />}
              <span className={styles.skeletonLines}>
                <span />
                <span />
              </span>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

export function DiaryMore({ ref, children }: { ref?: Ref<HTMLDivElement>; children?: ReactNode }) {
  return (
    <div ref={ref} className={styles.more}>
      {children}
    </div>
  );
}

// —— A game's history: its playthroughs ——

export function HistorySection({
  title,
  action,
  children,
}: {
  title: string;
  action: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.history} aria-labelledby={id}>
      <div className={styles.historyHead}>
        <h2 id={id} className={styles.historyTitle}>
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PlaythroughList({ children }: { children: ReactNode }) {
  return <ul className={styles.playthroughs}>{children}</ul>;
}

interface PlaythroughRowProps extends ComponentProps<"button"> {
  number: string;
  platform: string;
  dates: string;
  result: string;
}

export function PlaythroughRow({ number, platform, dates, result, ...props }: PlaythroughRowProps) {
  return (
    <li>
      <button type="button" {...props} className={styles.playthrough}>
        <span className={styles.ptNumber}>{number}</span>
        <span className={styles.ptWhere}>
          {platform}
          <span className={styles.ptDates}> · {dates}</span>
        </span>
        <span className={styles.ptResult}>{result}</span>
      </button>
    </li>
  );
}

// —— Fields of the windows ——

export function FieldRow({ children }: { children: ReactNode }) {
  return <div className={styles.fieldRow}>{children}</div>;
}

interface LabelledProps {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}

export function SelectField({
  label,
  error,
  children,
  ...select
}: LabelledProps & ComponentProps<"select">) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <select {...select} id={id} className={styles.select}>
        {children}
      </select>
      <p className={styles.error} aria-live="polite">
        {error}
      </p>
    </div>
  );
}

export function DateField({ label, error, ...input }: LabelledProps & ComponentProps<"input">) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <input
        type="date"
        {...input}
        id={id}
        className={styles.input}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      <p id={errorId} className={styles.error} aria-live="polite">
        {error}
      </p>
    </div>
  );
}

export function TextAreaField({
  label,
  error,
  hint,
  ...area
}: LabelledProps & ComponentProps<"textarea">) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <textarea
        {...area}
        id={id}
        className={styles.area}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? noteId : undefined}
      />
      <p id={noteId} className={error ? styles.error : styles.hint} aria-live="polite">
        {error ?? hint}
      </p>
    </div>
  );
}

export function DurationField({
  label,
  hoursLabel,
  minutesLabel,
  hours,
  minutes,
  onHours,
  onMinutes,
  hoursUnit,
  minutesUnit,
  error,
}: {
  label: string;
  hoursLabel: string;
  minutesLabel: string;
  hours: string;
  minutes: string;
  onHours: (value: string) => void;
  onMinutes: (value: string) => void;
  hoursUnit: string;
  minutesUnit: string;
  error?: string | undefined;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const common = {
    inputMode: "numeric" as const,
    className: styles.number,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  };
  return (
    <div className={styles.field} role="group" aria-labelledby={id}>
      <span id={id} className={styles.label}>
        {label}
      </span>
      <div className={styles.duration}>
        <input
          {...common}
          aria-label={hoursLabel}
          value={hours}
          onChange={({ target }) => {
            onHours(target.value.replace(/\D/gu, "").slice(0, 2));
          }}
        />
        <span className={styles.unit}>{hoursUnit}</span>
        <input
          {...common}
          aria-label={minutesLabel}
          value={minutes}
          onChange={({ target }) => {
            onMinutes(target.value.replace(/\D/gu, "").slice(0, 2));
          }}
        />
        <span className={styles.unit}>{minutesUnit}</span>
      </div>
      <p id={errorId} className={styles.error} aria-live="polite">
        {error}
      </p>
    </div>
  );
}

export function ChoiceField({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <span id={id} className={styles.label}>
        {label}
      </span>
      <div className={styles.choice} role="group" aria-labelledby={id}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => {
              onChange(option.value);
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The game a note is about, once picked, with a way to pick another. */
export function PickedGame({
  label,
  name,
  coverUrl,
  changeLabel,
  onChange,
}: {
  label: string;
  name: string;
  coverUrl: string | null;
  changeLabel: string;
  onChange: () => void;
}) {
  return (
    <div className={styles.field}>
      <span className={styles.label}>{label}</span>
      <div className={styles.picked}>
        <Cover src={coverUrl} />
        <span className={styles.pickedName}>{name}</span>
        <button type="button" className={styles.link} onClick={onChange}>
          {changeLabel}
        </button>
      </div>
    </div>
  );
}

export function GameChoices({ children }: { children: ReactNode }) {
  return <ul className={styles.choices}>{children}</ul>;
}

export function GameChoice({
  name,
  coverUrl,
  onPick,
}: {
  name: string;
  coverUrl: string | null;
  onPick: () => void;
}) {
  return (
    <li>
      <button type="button" className={styles.choiceGame} onClick={onPick}>
        <Cover src={coverUrl} />
        <span>{name}</span>
      </button>
    </li>
  );
}

export function DangerLink(props: ComponentProps<"button">) {
  return <button type="button" {...props} className={styles.danger} />;
}
