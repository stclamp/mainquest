import { Tooltip } from "@base-ui/react/tooltip";
import { NavArrowLeft, NavArrowRight } from "iconoir-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ComponentProps, ReactNode, Ref } from "react";
import styles from "./DiaryDays.module.css";

// —— The head of the diary ——

export function DiaryViewSwitch<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className={styles.views}>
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
  );
}

export function DiaryTop({ children }: { children: ReactNode }) {
  return <div className={styles.top}>{children}</div>;
}

export function DiaryPage({ children }: { children: ReactNode }) {
  return <div className={styles.page}>{children}</div>;
}

// —— Ten weeks, a bar a day ——

export interface StripBar {
  date: string;
  label: string;
  /** Played: a bar of this share of the full height. Events only: a dot. Nothing: a line. */
  shape: "bar" | "dot" | "none";
  height: number;
  color: string | undefined;
  picked: boolean;
}

export function DiaryStrip({
  label,
  bars,
  months,
  hint,
  onPick,
  loading = false,
}: {
  label: string;
  bars: StripBar[];
  /** Names under the bars, each from the bar its month starts at. */
  months: { name: string; start: number; span: number }[];
  hint: string | null;
  onPick: (date: string) => void;
  loading?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // On a phone the strip scrolls sideways: the latest days are the ones to see first. Once, so
  // that a strip scrolled back by hand stays where it was.
  useLayoutEffect(() => {
    const node = scroller.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, []);
  const columns = { "--days": bars.length } as CSSProperties;
  return (
    <section className={styles.strip} aria-label={label} aria-busy={loading || undefined}>
      <div className={styles.stripScroll} ref={scroller}>
        <div className={styles.bars} style={columns}>
          {bars.map((bar) =>
            bar.shape === "none" ? (
              <span key={bar.date} className={styles.bar} aria-hidden="true">
                <span className={styles.barNone} />
              </span>
            ) : (
              <button
                key={bar.date}
                type="button"
                className={styles.bar}
                aria-label={bar.label}
                aria-pressed={bar.picked}
                onClick={() => {
                  onPick(bar.date);
                }}
              >
                {bar.shape === "bar" ? (
                  <span
                    className={styles.barFill}
                    style={{
                      height: `${String(Math.round(Math.min(1, bar.height) * 100))}%`,
                      ...(bar.color ? { background: bar.color } : {}),
                    }}
                  />
                ) : (
                  <span className={styles.barDot} />
                )}
              </button>
            ),
          )}
        </div>
        <div className={styles.months} style={columns} aria-hidden="true">
          {months.map((month) => (
            <span
              key={month.start}
              style={{ gridColumn: `${String(month.start + 1)} / span ${String(month.span)}` }}
            >
              {month.name}
            </span>
          ))}
        </div>
      </div>
      {hint ? <p className={styles.hint}>{hint}</p> : null}
    </section>
  );
}

export function DiaryStripSkeleton({ days }: { days: number }) {
  return (
    <div className={styles.strip} aria-hidden="true">
      <div className={styles.bars} style={{ "--days": days } as CSSProperties}>
        {Array.from({ length: days }, (_, index) => (
          <span key={index} className={styles.bar}>
            <span className={styles.barNone} />
          </span>
        ))}
      </div>
    </div>
  );
}

// —— A day ——

interface DayProps {
  /** For scrolling to it from the strip. */
  id?: string | undefined;
  title: string;
  weekday: string;
  /** "Platinum" or "All achievements", under the date. */
  mark?: string | undefined;
  total?: { value: string; label: string } | undefined;
  /** The cover tint of the game whose set was earned whole: the whole day lies on it. */
  tint?: string | undefined;
  picked?: boolean;
  children: ReactNode;
}

export function DiaryDayBlock({
  id,
  title,
  weekday,
  mark,
  total,
  tint,
  picked,
  children,
}: DayProps) {
  const headingId = useId();
  return (
    <section
      id={id}
      className={mark ? styles.dayFull : styles.day}
      style={tint ? { background: tint } : undefined}
      aria-labelledby={headingId}
      data-picked={picked === true ? true : undefined}
      tabIndex={-1}
    >
      <div className={styles.date}>
        <h2 id={headingId} className={styles.dateTitle}>
          {title}
          <span className={styles.hidden}>,</span> <span className={styles.weekday}>{weekday}</span>
        </h2>
        {mark ? <span className={styles.mark}>{mark}</span> : null}
        {total ? (
          <p className={styles.total}>
            {total.value}
            <span>{total.label}</span>
          </p>
        ) : null}
      </div>
      <div className={styles.dayBody}>{children}</div>
    </section>
  );
}

export function DiaryTiles({
  ref,
  children,
}: {
  ref?: Ref<HTMLUListElement>;
  children: ReactNode;
}) {
  return (
    <ul ref={ref} className={styles.tiles}>
      {children}
    </ul>
  );
}

export function DiaryCover({ src, size }: { src: string | null; size?: "mini" | undefined }) {
  const [failed, setFailed] = useState(false);
  const className = size === "mini" ? styles.mini : styles.cover;
  if (src === null || failed)
    return <span className={`${className ?? ""} ${styles.noCover ?? ""}`} />;
  return (
    <img
      className={className}
      src={src}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

interface TileProps {
  /** The cover inside a link to the game, or a box for a line about many games. */
  cover: ReactNode;
  badge?: string | undefined;
  name: ReactNode;
  hours?: { value: string; source?: string | undefined } | undefined;
  children?: ReactNode;
  /** A set earned whole: the tile widens with its card beside the cover. */
  card?: ReactNode;
}

export function DiaryTile({ cover, badge, name, hours, children, card }: TileProps) {
  return (
    <li className={card ? styles.tileWide : styles.tile}>
      <div className={styles.tileMain}>
        <div className={styles.coverBox}>
          {cover}
          {badge ? <span className={styles.badge}>{badge}</span> : null}
        </div>
        <p className={styles.tileName}>{name}</p>
        {hours ? (
          <p className={styles.hours}>
            {hours.value}
            {hours.source ? <small>{hours.source}</small> : null}
          </p>
        ) : null}
        {children}
      </div>
      {card}
    </li>
  );
}

/** Where a cover goes for a line about many games or an import: an icon instead. */
export function DiaryCoverIcon({ kind }: { kind: "many" | "import" }) {
  return (
    <span className={`${styles.cover ?? ""} ${styles.coverIcon ?? ""}`} aria-hidden="true">
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        {kind === "import" ? (
          <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
        ) : (
          <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
        )}
      </svg>
    </span>
  );
}

export function DiaryCoverLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.coverLink} />;
}

export function DiaryEvent({ children }: { children: ReactNode }) {
  return <p className={styles.event}>{children}</p>;
}

/** "+5 games", as tall as a tile, opening the rest of the day. */
export function DiaryMoreTile({
  label,
  expanded,
  onClick,
}: {
  label: string;
  expanded: boolean;
  onClick: () => void;
}) {
  return (
    <li className={styles.tile}>
      <button type="button" className={styles.moreTile} aria-expanded={expanded} onClick={onClick}>
        {label}
      </button>
    </li>
  );
}

export function DiaryLine({ children }: { children: ReactNode }) {
  return <p className={styles.line}>{children}</p>;
}

export function DiaryTextButton(props: ComponentProps<"button">) {
  return <button type="button" {...props} className={styles.textButton} />;
}

// —— Trophies and achievements ——

export interface TrophyTip {
  key: string;
  name: string;
  iconUrl: string | null;
  detail: string;
  /** "Bronze trophy · 9.2% of players have it". */
  facts: string;
  /** "Earned 12 July 2026". */
  earned: string;
}

function TrophyImage({ url, className }: { url: string | null; className: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (url === null || failed)
    return <span className={`${className ?? ""} ${styles.iconEmpty ?? ""}`} />;
  return (
    <img
      className={className}
      src={url}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

/**
 * A row of icons; each shows what it is on hover, on focus, or on a tap on a phone. One tip is
 * open at a time across the whole diary, so the one open is the caller's to keep.
 */
export function DiaryTrophies({
  items,
  open,
  onOpen,
  size = 24,
  more,
}: {
  items: TrophyTip[];
  open: string | null;
  onOpen: (key: string | null) => void;
  size?: 24 | 32;
  /** Said for the icons that do not fit, as "+12". */
  more?: string | undefined;
}) {
  return (
    <ul className={size === 32 ? styles.trophiesLarge : styles.trophies}>
      {items.map((item) => (
        <TrophyButton
          key={item.key}
          item={item}
          open={open === item.key}
          onOpenChange={(next) => {
            if (next) onOpen(item.key);
            else if (open === item.key) onOpen(null);
          }}
        />
      ))}
      {more ? <li className={styles.trophiesMore}>{more}</li> : null}
    </ul>
  );
}

function TrophyButton({
  item,
  open,
  onOpenChange,
}: {
  item: TrophyTip;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const tipId = useId();
  // A tap has no hover to open on, so it toggles; a mouse already opened it by hovering.
  const pointer = useRef<string>("mouse");
  return (
    <li>
      <Tooltip.Root
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
        }}
      >
        <Tooltip.Trigger
          delay={0}
          closeDelay={0}
          closeOnClick={false}
          render={
            <button
              type="button"
              className={styles.trophy}
              aria-label={item.name}
              aria-describedby={open ? tipId : undefined}
              onPointerDown={(event) => {
                pointer.current = event.pointerType;
              }}
              onClick={() => {
                if (pointer.current !== "mouse") onOpenChange(!open);
                pointer.current = "mouse";
              }}
            />
          }
        >
          <TrophyImage url={item.iconUrl} className={styles.trophyIcon} />
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Positioner
            className={styles.tipPositioner}
            side="bottom"
            align="start"
            sideOffset={8}
            collisionPadding={16}
          >
            <Tooltip.Popup id={tipId} role="tooltip" className={styles.tip}>
              <TrophyImage url={item.iconUrl} className={styles.tipIcon} />
              <p className={styles.tipName}>{item.name}</p>
              {item.detail ? <p className={styles.tipDetail}>{item.detail}</p> : null}
              {item.facts ? <p className={styles.tipFacts}>{item.facts}</p> : null}
              <p className={styles.tipEarned}>{item.earned}</p>
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </li>
  );
}

/** The platinum, or a whole set, beside its game's cover. */
export function DiarySetCard({
  iconUrl,
  kicker,
  title,
  detail,
  rarity,
  footer,
  layout = "column",
}: {
  iconUrl: string | null;
  kicker: string;
  title: string;
  detail?: string | undefined;
  rarity?: string | undefined;
  footer: string;
  /** On a game's own page the icon sits to the left of the words. */
  layout?: "column" | "row";
}) {
  return (
    <div className={layout === "row" ? styles.cardRow : styles.card}>
      <TrophyImage url={iconUrl} className={styles.cardIcon} />
      <div>
        <p className={styles.cardKicker}>{kicker}</p>
        <p className={styles.cardTitle}>{title}</p>
        {detail ? <p className={styles.cardDetail}>{detail}</p> : null}
        {rarity ? <p className={styles.cardRarity}>{rarity}</p> : null}
        <p className={styles.cardFooter}>{footer}</p>
      </div>
    </div>
  );
}

/** The person's own words, large, under the day's games; a long text is cut until asked. */
export function DiaryQuote({
  cover,
  text,
  meta,
  moreLabel,
}: {
  cover?: ReactNode;
  text: string;
  meta: ReactNode;
  moreLabel: string;
}) {
  const [full, setFull] = useState(false);
  const long = text.split("\n").length > 6 || text.length > 480;
  return (
    <figure className={styles.quote}>
      {cover}
      <div className={styles.quoteBody}>
        <blockquote className={full || !long ? styles.quoteText : styles.quoteTextCut}>
          <p>«{text}»</p>
        </blockquote>
        {long && !full ? (
          <button
            type="button"
            className={styles.textButton}
            onClick={() => {
              setFull(true);
            }}
          >
            {moreLabel}
          </button>
        ) : null}
        <figcaption className={styles.quoteMeta}>{meta}</figcaption>
      </div>
    </figure>
  );
}

// —— A game's own day: lines instead of tiles ——

export function DiaryLines({ children }: { children: ReactNode }) {
  return <ul className={styles.lines}>{children}</ul>;
}

export function DiaryLineItem({
  word,
  detail,
  time,
}: {
  word: ReactNode;
  detail?: ReactNode;
  time?: string | undefined;
}) {
  return (
    <li className={styles.lineItem}>
      <span>
        <b>{word}</b>
        {detail ? <> {detail}</> : null}
      </span>
      {time ? <span className={styles.lineTime}>{time}</span> : null}
    </li>
  );
}

export function DiaryFeedSkeleton({ days = 3, bare = false }: { days?: number; bare?: boolean }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: days }, (_, day) => (
        <div key={day} className={styles.day}>
          <div className={styles.date}>
            <span className={styles.skeletonDate} />
          </div>
          <div className={bare ? styles.skeletonLines : styles.tiles}>
            {[0, 1].map((tile) => (
              <span key={tile} className={bare ? styles.skeletonLine : styles.skeletonTile} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// —— A month ——

export function CalendarHead({
  title,
  total,
  previous,
  next,
}: {
  title: string;
  total: string | null;
  previous: { label: string; disabled: boolean; onClick: () => void };
  next: { label: string; disabled: boolean; onClick: () => void };
}) {
  return (
    <div className={styles.calHead}>
      <button
        type="button"
        className={styles.arrow}
        aria-label={previous.label}
        disabled={previous.disabled}
        onClick={previous.onClick}
      >
        <NavArrowLeft aria-hidden="true" />
      </button>
      <h2 className={styles.month} aria-live="polite">
        {title}
      </h2>
      <button
        type="button"
        className={styles.arrow}
        aria-label={next.label}
        disabled={next.disabled}
        onClick={next.onClick}
      >
        <NavArrowRight aria-hidden="true" />
      </button>
      {total ? <span className={styles.monthTotal}>{total}</span> : null}
    </div>
  );
}

export function CalendarWeekdays({ names }: { names: string[] }) {
  return (
    <div className={styles.weekdays} aria-hidden="true">
      {names.map((name) => (
        <span key={name}>{name}</span>
      ))}
    </div>
  );
}

export function CalendarWeek({ cells, panel }: { cells: ReactNode; panel?: ReactNode }) {
  return (
    <div>
      <div className={styles.week}>{cells}</div>
      {panel}
    </div>
  );
}

export interface CalendarCellProps {
  ref?: Ref<HTMLButtonElement>;
  day: number;
  label: string;
  /** A day of the next or previous month, shown empty. */
  outside?: boolean;
  today?: boolean;
  covers: (string | null)[];
  hours?: string | undefined;
  completed?: boolean;
  trophies?: boolean;
  /** A set earned whole that day. */
  full?:
    | {
        mark: string;
        cover: string | null;
        medal: string | null;
        /** The game's name, when it is the only one that day. */
        name?: string | undefined;
        tint?: string | undefined;
      }
    | undefined;
  expanded?: boolean;
  /** Without one the day is empty and opens nothing. */
  onClick?: (() => void) | undefined;
}

export function CalendarCell({
  ref,
  day,
  label,
  outside = false,
  today = false,
  covers,
  hours,
  completed = false,
  trophies = false,
  full,
  expanded = false,
  onClick,
}: CalendarCellProps) {
  if (outside) return <span className={styles.cellOutside} aria-hidden="true" />;
  // A day with nothing in it has nothing to open.
  const empty = onClick === undefined;
  const body = (
    <>
      <span className={styles.cellTop}>
        <span className={today ? styles.numToday : styles.num}>{day}</span>
        {full ? <span className={styles.cellMark}>{full.mark}</span> : null}
        {completed && !full ? (
          <span className={styles.check} aria-hidden="true">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
            >
              <path d="M5 13l4 4L19 7" />
            </svg>
          </span>
        ) : null}
      </span>
      <span className={styles.cellBottom}>
        {full ? (
          <span className={styles.fullCover}>
            <DiaryCover src={full.cover} size="mini" />
            <TrophyImage url={full.medal} className={styles.medal} />
          </span>
        ) : null}
        <span className={styles.minis}>
          {covers.map((cover, index) => (
            <DiaryCover key={index} src={cover} size="mini" />
          ))}
        </span>
        {full?.name ? <span className={styles.fullName}>{full.name}</span> : null}
        {trophies && !full ? <span className={styles.trophyDot} aria-hidden="true" /> : null}
        {hours ? <span className={styles.cellHours}>{hours}</span> : null}
      </span>
    </>
  );
  if (empty) {
    return (
      <span className={styles.cellEmpty}>
        <span className={styles.cellTop}>
          <span className={today ? styles.numToday : styles.num}>{day}</span>
        </span>
      </span>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      className={full ? styles.cellFull : styles.cell}
      style={
        full?.tint
          ? ({ background: full.tint, "--medal-ring": full.tint } as CSSProperties)
          : undefined
      }
      aria-label={label}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {body}
    </button>
  );
}

export function CalendarPanel({
  label,
  title,
  total,
  closeLabel,
  onClose,
  pointer,
  onKeyDown,
  children,
}: {
  label: string;
  title: string;
  total: string | null;
  closeLabel: string;
  onClose: () => void;
  /** Where the picked day's column is, from the left, as a share of the week. */
  pointer: number;
  onKeyDown?: ComponentProps<"div">["onKeyDown"];
  children: ReactNode;
}) {
  return (
    <div className={styles.panel} role="region" aria-label={label} onKeyDown={onKeyDown}>
      <span
        className={styles.pointer}
        style={{ left: `calc(${String(pointer * 100)}% - 6px)` }}
        aria-hidden="true"
      />
      <div className={styles.panelHead}>
        <h3>{title}</h3>
        {total ? <span>{total}</span> : null}
        <button type="button" className={styles.textButton} onClick={onClose}>
          {closeLabel}
        </button>
      </div>
      {children}
    </div>
  );
}

export function CalendarMessage({ children }: { children: ReactNode }) {
  return <div className={styles.calMessage}>{children}</div>;
}
