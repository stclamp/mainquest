import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Search } from "iconoir-react";
import { MAX_QUERY_LENGTH, useFocusOn } from "./SearchForm.js";
import formStyles from "./SearchForm.module.css";
import styles from "./SearchBox.module.css";

const List = createContext({ listId: "", label: "", activeId: null as string | null });

const OPTION = "[data-search-option]";

/** An open panel belongs to a row of the list, though it lives elsewhere in the page. */
const isPanelOpen = () => document.querySelector("[role=dialog]") !== null;

interface SearchBoxProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Shrinks to a mark while empty and out of focus. */
  collapsible?: boolean;
  /** The field takes focus each time this changes to a new value. */
  focusKey?: string | undefined;
  children: ReactNode;
}

/**
 * A field with a list under it. The list stays beside the field in the page, so that Tab goes
 * from the field to the buttons in the rows. Focus otherwise stays in the field and the arrow
 * keys only mark a row, so typing carries on. The rows are a grid rather than a listbox,
 * which can't contain buttons.
 */
export function SearchBox({
  label,
  value,
  onValueChange,
  onSubmit,
  open,
  onOpenChange,
  collapsible = false,
  focusKey,
  children,
}: SearchBoxProps) {
  const listId = useId();
  const root = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  useFocusOn(focusKey, input);

  useEffect(() => {
    if (!open) return;
    const closeIfOutside = ({ target }: Event) => {
      if (target instanceof Node && root.current?.contains(target)) return;
      if (isPanelOpen()) return;
      setActiveId(null);
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", closeIfOutside);
    document.addEventListener("focusin", closeIfOutside);
    return () => {
      document.removeEventListener("pointerdown", closeIfOutside);
      document.removeEventListener("focusin", closeIfOutside);
    };
  }, [open, onOpenChange]);

  function close() {
    setActiveId(null);
    onOpenChange(false);
  }

  function moveActive(step: number) {
    const options = [...(root.current?.querySelectorAll(OPTION) ?? [])];
    const current = options.findIndex(({ id }) => id === activeId);
    // One step past either end comes back to the field and its text.
    const next = (current + 1 + step + options.length + 1) % (options.length + 1);
    const option = options[next - 1];
    setActiveId(option?.id ?? null);
    // The list can be taller than the window, and marking a row doesn't move focus to it.
    option?.scrollIntoView({ block: "nearest" });
  }

  function onFieldKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (open) moveActive(event.key === "ArrowDown" ? 1 : -1);
      else onOpenChange(true);
    } else if (event.key === "Enter" && open && activeId) {
      // Rows may have changed since this one was marked, and then Enter means the field.
      const option = document.getElementById(activeId);
      if (!option) return;
      event.preventDefault();
      option.click();
    }
  }

  function onKey(event: KeyboardEvent<HTMLFormElement>) {
    // Keys pressed in a row's panel arrive here through the portal, and are the panel's own.
    if (event.key !== "Escape" || !open) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    // Otherwise the browser also empties a field of this type.
    event.preventDefault();
    close();
    input.current?.focus();
  }

  return (
    <form
      ref={root}
      role="search"
      className={[formStyles.form, collapsible ? styles.collapsible : ""].join(" ")}
      onKeyDown={onKey}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label>
        <span className={formStyles.label}>{label}</span>
        {collapsible ? <Search aria-hidden="true" className={styles.collapsedIcon} /> : null}
        <input
          ref={input}
          className={formStyles.input}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-haspopup="grid"
          aria-controls={listId}
          aria-activedescendant={open && activeId ? activeId : undefined}
          value={value}
          placeholder={label}
          autoComplete="off"
          maxLength={MAX_QUERY_LENGTH}
          onChange={(event) => {
            setActiveId(null);
            onValueChange(event.target.value);
            onOpenChange(true);
          }}
          onClick={() => {
            onOpenChange(true);
          }}
          onKeyDown={onFieldKey}
        />
      </label>
      {open ? (
        <div className={styles.popup}>
          <List value={{ listId, label, activeId }}>{children}</List>
        </div>
      ) : null}
    </form>
  );
}

export function SearchList({ children }: { children: ReactNode }) {
  const { listId, label } = useContext(List);

  return (
    <div id={listId} role="grid" aria-label={label}>
      {children}
    </div>
  );
}

export function SearchBlock({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();

  return (
    <div role="rowgroup" className={styles.block} aria-labelledby={titleId}>
      <div id={titleId} className={styles.blockTitle} aria-hidden="true">
        {title}
      </div>
      {children}
    </div>
  );
}

function useOption() {
  const id = useId();
  const { activeId } = useContext(List);

  return {
    id,
    role: "gridcell",
    tabIndex: -1,
    "data-search-option": "",
    "data-active": activeId === id ? "" : undefined,
  };
}

interface SearchRowProps extends ComponentProps<"a"> {
  name: string;
  coverUrl: string | null;
  details: ReactNode;
  /** Sits beside the row and not inside it, so that it takes focus on its own. */
  button?: ReactNode;
}

export function SearchRow({ name, coverUrl, details, button, ...props }: SearchRowProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const option = useOption();

  return (
    <div role="row" className={styles.row}>
      <a {...props} {...option} className={styles.option}>
        {coverUrl === null || coverFailed ? (
          <span className={styles.noCover} />
        ) : (
          <img
            className={styles.cover}
            src={coverUrl}
            alt=""
            loading="lazy"
            onError={() => {
              setCoverFailed(true);
            }}
          />
        )}
        <span className={styles.text}>
          <span className={styles.name}>{name}</span>
          <span className={styles.details}>{details}</span>
        </span>
      </a>
      {button ? <div role="gridcell">{button}</div> : null}
    </div>
  );
}

/** The last row, which leads to the full results. */
export function SearchMore(props: ComponentProps<"a">) {
  const option = useOption();

  return (
    <div role="row" className={styles.moreRow}>
      <a {...props} {...option} className={styles.more} />
    </div>
  );
}

/** A row the arrow keys pass over, because there is nothing to choose on it. */
export function SearchLine({ children }: { children: ReactNode }) {
  return (
    <div role="row" className={styles.line}>
      <div role="gridcell">{children}</div>
    </div>
  );
}

export function SearchSkeleton({ rows }: { rows: number }) {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={styles.skeletonRow} />
      ))}
    </div>
  );
}
