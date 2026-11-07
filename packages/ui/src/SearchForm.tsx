import { useEffect, useRef, type ReactNode } from "react";
import styles from "./SearchForm.module.css";

export const MAX_QUERY_LENGTH = 100;

interface SearchFormProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  /** The field takes focus each time this changes to a new value. */
  focusKey?: string | undefined;
}

/** The field at the top of the search screen, on phones, where the header has none. */
export function SearchForm({ label, value, onValueChange, onSubmit, focusKey }: SearchFormProps) {
  const input = useRef<HTMLInputElement>(null);
  useFocusOn(focusKey, input);

  return (
    <form
      role="search"
      className={styles.pageForm}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label>
        <span className={styles.label}>{label}</span>
        <input
          ref={input}
          className={styles.pageInput}
          type="search"
          value={value}
          placeholder={label}
          autoComplete="off"
          maxLength={MAX_QUERY_LENGTH}
          onChange={(event) => {
            onValueChange(event.target.value);
          }}
        />
      </label>
    </form>
  );
}

/** Heard and not seen: the results on screen already say the same. */
export function SearchStatus({ children }: { children: ReactNode }) {
  return (
    <span className={styles.label} role="status">
      {children}
    </span>
  );
}

/**
 * Focuses the field when the key changes. A field hidden at this width can't take focus, so
 * where the page has two, the one on screen ends up with it.
 */
export function useFocusOn(
  focusKey: string | undefined,
  input: { current: HTMLInputElement | null },
) {
  useEffect(() => {
    if (focusKey !== undefined) input.current?.focus();
  }, [focusKey, input]);
}
