import { Check, MoreHoriz, Plus, Sort, Xmark } from "iconoir-react";
import { useId, useRef, useState } from "react";
import type { ComponentProps, ReactNode, Ref } from "react";
import styles from "./Library.module.css";

const STAR_COUNT = 5;

/** The bar under the title: the tabs, and how the list is ordered beside them. */
export function ListBar({ children }: { children: ReactNode }) {
  return <div className={styles.listBar}>{children}</div>;
}

export function ListBarSkeleton() {
  return <div className={styles.listBarSkeleton} aria-hidden="true" />;
}

export function Tabs(props: ComponentProps<"nav">) {
  return <nav {...props} className={styles.tabs} />;
}

/** Tabs that switch what is shown under them, rather than leading to another page. */
export function TabList(props: ComponentProps<"div">) {
  return <div role="tablist" {...props} className={styles.tabs} />;
}

interface TabProps extends ComponentProps<"a"> {
  /** Set here, because a tab is current by its filter, whatever else the address holds. */
  current: boolean;
  count?: number | string | undefined;
}

export function Tab({ current, count, children, ...props }: TabProps) {
  // In a tab list a tab is chosen rather than being the current page.
  const state =
    props.role === "tab"
      ? { "aria-selected": current }
      : { "aria-current": current ? ("page" as const) : undefined };
  return (
    <a {...props} className={styles.tab} {...state}>
      {children}
      {count === undefined ? null : <span className={styles.tabCount}> {count}</span>}
    </a>
  );
}

interface SortButtonProps extends ComponentProps<"button"> {
  /** On a phone only the icon shows, and this stays as its name for screen readers. */
  label: string;
}

export function SortButton({ label, ...props }: SortButtonProps) {
  return (
    <button type="button" {...props} className={styles.sort}>
      <Sort aria-hidden="true" className={styles.sortIcon} />
      <span className={styles.sortLabel}>{label}</span>
    </button>
  );
}

interface CoverGridProps extends ComponentProps<"ul"> {
  /** How many covers fit in a row on a computer. */
  perRow?: 5 | 6;
}

export function CoverGrid({ perRow = 6, ...props }: CoverGridProps) {
  return <ul {...props} className={perRow === 5 ? styles.grid5 : styles.grid} />;
}

interface CoverItemProps extends ComponentProps<"li"> {
  cover: ReactNode;
  button: ReactNode;
  caption: ReactNode;
  /** The name under the cover, for those who want it. */
  title?: string | undefined;
}

export function CoverItem({ cover, button, caption, title, ...props }: CoverItemProps) {
  return (
    <li {...props} className={styles.item}>
      <div className={styles.cover}>
        {cover}
        {button}
      </div>
      {title === undefined ? null : <p className={styles.itemTitle}>{title}</p>}
      <div className={styles.caption}>{caption}</div>
    </li>
  );
}

/**
 * The start of the line under a cover: the rating, and the status when it no longer matches
 * the open filter.
 */
export function CaptionStart({ children }: { children: ReactNode }) {
  return <span className={styles.captionStart}>{children}</span>;
}

export function GameList(props: ComponentProps<"ul">) {
  return <ul {...props} className={styles.list} />;
}

interface GameListRowProps extends ComponentProps<"li"> {
  cover: ReactNode;
  name: ReactNode;
  year: number | null;
  /** Named on the line of the year. */
  services: string[];
  /** Said before the services to a screen reader, which can't see whose names they are. */
  servicesLabel: string;
  status: string;
  rating: ReactNode;
  button: ReactNode;
}

export function GameListRow({
  cover,
  name,
  year,
  services,
  servicesLabel,
  status,
  rating,
  button,
  ...props
}: GameListRowProps) {
  return (
    <li {...props} className={styles.listRow}>
      <div className={styles.listCover}>{cover}</div>
      <div className={styles.listName}>
        {name}
        {year === null && services.length === 0 ? null : (
          <span className={styles.listYear}>
            {year}
            {year !== null && services.length > 0 ? " · " : null}
            {services.length > 0 ? (
              <>
                <span className={styles.listSpoken}>{servicesLabel} </span>
                {services.join(" · ")}
              </>
            ) : null}
          </span>
        )}
      </div>
      <span className={styles.listStatus}>{status}</span>
      <span className={styles.listRating}>{rating}</span>
      {button}
    </li>
  );
}

export function ViewButtons({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div role="group" aria-label={label} className={styles.viewButtons}>
      {children}
    </div>
  );
}

interface ViewButtonProps extends ComponentProps<"button"> {
  label: string;
  pressed: boolean;
  /** A phone has one grid instead of a choice of row sizes. */
  desktopOnly?: boolean;
  phoneOnly?: boolean;
}

export function ViewButton({
  label,
  pressed,
  desktopOnly,
  phoneOnly,
  children,
  ...props
}: ViewButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={
        desktopOnly ? styles.viewButtonWide : phoneOnly ? styles.viewButtonPhone : styles.viewButton
      }
      aria-label={label}
      title={label}
      aria-pressed={pressed}
    >
      {children}
    </button>
  );
}

interface ToggleButtonProps extends ComponentProps<"button"> {
  pressed: boolean;
}

export function ToggleButton({ pressed, ...props }: ToggleButtonProps) {
  return <button type="button" {...props} className={styles.toggle} aria-pressed={pressed} />;
}

export function CoverLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.coverLink} />;
}

interface CoverImageProps {
  src: string | null;
  name: string;
}

export function CoverImage({ src, name }: CoverImageProps) {
  const [failed, setFailed] = useState(false);

  if (src === null || failed) return <span className={styles.noCover}>{name}</span>;

  return (
    <img
      className={styles.image}
      src={src}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

interface CoverGridSkeletonProps {
  count: number;
  perRow?: 5 | 6;
  /** Cut to the first row, however many covers fit across this screen. */
  oneRow?: boolean;
}

/** Holds the place of covers on their way, at the height they will take. */
export function CoverGridSkeleton({ count, perRow = 6, oneRow = false }: CoverGridSkeletonProps) {
  return (
    <div
      className={[
        oneRow ? styles.gridSkeletonRow : styles.gridSkeleton,
        perRow === 5 ? styles.gridSkeleton5 : "",
      ].join(" ")}
      aria-hidden="true"
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={styles.coverSkeleton} />
      ))}
    </div>
  );
}

/** The end of a list: holds what is on its way, or why it didn't come. */
export function ListMore({ children }: { children: ReactNode }) {
  return <div className={styles.more}>{children}</div>;
}

interface QuickButtonProps extends ComponentProps<"button"> {
  /** A game that isn't in the collection yet shows a plus. */
  isNew: boolean;
  /** Over a cover it stays out of the way until wanted. On its own it is always there. */
  onCover?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function QuickButton({ isNew, onCover = true, ...props }: QuickButtonProps) {
  return (
    <button type="button" {...props} className={onCover ? styles.quickOnCover : styles.quick}>
      {isNew ? <Plus aria-hidden="true" /> : <MoreHoriz aria-hidden="true" />}
    </button>
  );
}

function Star({ fill }: { fill: "empty" | "half" | "full" }) {
  const path = (
    <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" />
  );

  return (
    <span className={styles.star}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.starBack}>
        {path}
      </svg>
      {fill === "empty" ? null : (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className={fill === "half" ? styles.starHalf : styles.starFull}
        >
          {path}
        </svg>
      )}
    </span>
  );
}

const starFill = (position: number, value: number) => {
  if (value >= position * 2) return "full";
  return value === position * 2 - 1 ? "half" : "empty";
};

interface StarsProps {
  /** Half-star steps, from 1 to 10. */
  value: number;
  label: string;
}

/** A rating to read. Only the earned stars show, so it stays quiet beside a cover. */
export function Stars({ value, label }: StarsProps) {
  const shown = Math.ceil(value / 2);

  return (
    <span className={styles.stars} role="img" aria-label={label}>
      {Array.from({ length: shown }, (_, index) => (
        <Star key={index} fill={starFill(index + 1, value)} />
      ))}
    </span>
  );
}

interface RatingInputProps {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  /** What a screen reader says for a value. */
  valueLabel: (value: number) => string;
  clearLabel: string;
  /** Sits on a picture and not in a panel. */
  onPicture?: boolean;
}

/**
 * Real radio buttons, one per half star, laid over the stars: arrows then step by half a
 * star by themselves. They can't clear a choice, which is why a separate button does.
 */
export function RatingInput({
  label,
  value,
  onChange,
  valueLabel,
  clearLabel,
  onPicture = false,
}: RatingInputProps) {
  const name = useId();
  const group = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const shown = hovered ?? value ?? 0;

  const clear = () => {
    onChange(null);
    // This button is about to go, and focus must not fall out of the panel with it.
    group.current?.querySelector("input")?.focus();
  };

  const half = (target: number) => (
    <input
      key={target}
      type="radio"
      name={name}
      className={styles.starTarget}
      aria-label={valueLabel(target)}
      checked={value === target}
      // Clicks and not changes, because choosing the current rating has to clear it,
      // and a radio button already chosen reports no change.
      readOnly
      onClick={() => {
        // The pointer still rests here, and must not keep showing a rating just cleared.
        setHovered(null);
        onChange(value === target ? null : target);
      }}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setHovered(target);
      }}
    />
  );

  return (
    <div className={onPicture ? styles.ratingOnPicture : styles.rating}>
      <div
        ref={group}
        role="radiogroup"
        aria-label={label}
        className={styles.ratingStars}
        onPointerLeave={() => {
          setHovered(null);
        }}
      >
        {Array.from({ length: STAR_COUNT }, (_, index) => {
          const position = index + 1;
          return (
            <span key={position} className={styles.ratingStar}>
              <Star fill={starFill(position, shown)} />
              {half(position * 2 - 1)}
              {half(position * 2)}
            </span>
          );
        })}
      </div>
      {onPicture ? (
        <button
          type="button"
          className={styles.clearRating}
          style={value === null ? { visibility: "hidden" } : undefined}
          onClick={clear}
        >
          {clearLabel}
        </button>
      ) : (
        // Its place stays taken while hidden, so that the first rating doesn't resize the panel.
        <button
          type="button"
          className={styles.clearRatingMark}
          aria-label={clearLabel}
          title={clearLabel}
          style={value === null ? { visibility: "hidden" } : undefined}
          onClick={clear}
        >
          <Xmark aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

interface StatusOptionsProps<T extends string> {
  label: string;
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  /** Pressing the status that is already chosen. */
  onReselect?: () => void;
}

export function StatusOptions<T extends string>({
  label,
  options,
  value,
  onChange,
  onReselect,
}: StatusOptionsProps<T>) {
  const name = useId();

  return (
    <div role="radiogroup" aria-label={label} className={styles.statuses}>
      {options.map((option) => (
        <label key={option.value} className={styles.status}>
          <input
            type="radio"
            name={name}
            className={styles.statusInput}
            checked={value === option.value}
            onChange={() => {
              onChange(option.value);
            }}
            // A radio that is already on has no change event. The second click of a double
            // click isn't a decision either: the first has only just chosen this status.
            onClick={({ detail }) => {
              if (value === option.value && detail === 1) onReselect?.();
            }}
            // Browsers don't even send a click for the space bar on such a radio. Waits for the
            // key to come up, or a key held down would press whatever takes focus next.
            onKeyDown={(event) => {
              if (event.key === " " && value === option.value) event.preventDefault();
            }}
            onKeyUp={(event) => {
              if (event.key === " " && value === option.value) onReselect?.();
            }}
          />
          {option.label}
          {value === option.value ? (
            <Check aria-hidden="true" className={styles.statusMark} />
          ) : null}
        </label>
      ))}
    </div>
  );
}

/** Says what became of a change, inside the panel it was made in. */
export function PanelMessage({ children }: { children: ReactNode }) {
  return (
    <div className={styles.panelMessage} aria-live="polite">
      {children}
    </div>
  );
}

/** Stays in the page while empty: screen readers only announce changes to a live region. */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className={styles.notice} role="status" aria-live="polite">
      {children ? <p className={styles.noticeText}>{children}</p> : null}
    </div>
  );
}
