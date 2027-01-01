import { Eye, EyeClosed } from "iconoir-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import logoUrl from "./assets/logo.svg";
import styles from "./Form.module.css";

/**
 * Screens outside the app: no header or menu. The picture is the mark itself, as a
 * new server has no games to show and nobody signed in should see someone's collection.
 */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className={styles.frame}>
      <img className={styles.crystal} src={logoUrl} alt="" />
      <div className={styles.brand}>MainQuest</div>
      <div className={styles.column}>{children}</div>
    </main>
  );
}

export function AuthTitle({ step, children }: { step?: string; children: ReactNode }) {
  return (
    <div className={styles.authHead}>
      {step ? <p className={styles.hint}>{step}</p> : null}
      <h1 className={styles.authTitle} data-screen-title="">
        {children}
      </h1>
    </div>
  );
}

/** The first thing on screen before anything is known, so it shows only the mark. */
export function Splash() {
  return (
    <div className={styles.splash}>
      <img src={logoUrl} alt="" width="22" height="48" />
    </div>
  );
}

/** Names the screen for screen readers where the design shows no heading. */
export function HiddenTitle({ children }: { children: ReactNode }) {
  return <h1 className={styles.hidden}>{children}</h1>;
}

/** Read out by screen readers when it changes, and not shown. */
export function HiddenStatus({ children }: { children?: ReactNode }) {
  return (
    <p className={styles.hidden} aria-live="polite">
      {children}
    </p>
  );
}

export function Form(props: ComponentProps<"form">) {
  // Native bubbles would answer in the browser's language, not the interface's.
  return <form noValidate {...props} className={styles.form} />;
}

interface FieldProps extends ComponentProps<"input"> {
  label: string;
  error?: string | undefined;
  children?: ReactNode;
}

export function Field({ label, error, children, ...input }: FieldProps) {
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <div className={styles.control}>
        <input
          {...input}
          id={id}
          className={styles.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        {children}
      </div>
      {/* Always rendered: a live region has to exist before its text changes to be announced. */}
      <p id={errorId} className={styles.error} aria-live="polite">
        {error}
      </p>
    </div>
  );
}

interface PasswordFieldProps extends Omit<FieldProps, "type" | "children"> {
  showLabel: string;
}

export function PasswordField({ showLabel, ...field }: PasswordFieldProps) {
  const [isShown, setIsShown] = useState(false);
  const Icon = isShown ? EyeClosed : Eye;

  return (
    <Field {...field} type={isShown ? "text" : "password"}>
      <button
        type="button"
        className={styles.reveal}
        aria-label={showLabel}
        aria-pressed={isShown}
        onClick={() => {
          setIsShown(!isShown);
        }}
      >
        <Icon aria-hidden="true" />
      </button>
    </Field>
  );
}

interface ButtonProps extends ComponentProps<"button"> {
  /** One main button per screen, and danger only for what cannot be undone. */
  variant?: "main" | "neutral" | "danger";
  /** Blocks it while keeping focus on it, which the disabled attribute would drop. */
  busy?: boolean;
}

export function Button({ variant = "neutral", busy = false, onClick, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={styles[variant]}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
    />
  );
}

/** An address that is a step of a form, so it looks like the form's other buttons. */
export function ButtonLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.link} />;
}

/** Numbered `li` steps of a form that is filled in with something from another site. */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className={styles.steps}>{children}</ol>;
}

/** Always rendered: a live region has to exist before its text changes to be announced. */
export function FormMessage({ children }: { children?: ReactNode }) {
  return (
    <p className={styles.message} aria-live="polite">
      {children}
    </p>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className={styles.hint}>{children}</p>;
}
