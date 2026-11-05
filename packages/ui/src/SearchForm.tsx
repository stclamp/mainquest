import styles from "./SearchForm.module.css";

interface SearchFormProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
}

export function SearchForm({ label, value, onValueChange, onSubmit }: SearchFormProps) {
  return (
    <form
      role="search"
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label>
        <span className={styles.label}>{label}</span>
        <input
          className={styles.input}
          type="search"
          value={value}
          placeholder={label}
          autoComplete="off"
          onChange={(event) => {
            onValueChange(event.target.value);
          }}
        />
      </label>
    </form>
  );
}
