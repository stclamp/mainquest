import { Plus } from "iconoir-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ComponentProps, ReactNode, Ref } from "react";
import styles from "./Game.module.css";

/** A frame from the game. A picture that won't load takes its whole strip away with it. */
export function GameBanner({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) return null;

  return (
    <div className={styles.banner}>
      <div className={styles.bannerFill}>
        <img
          className={styles.bannerImage}
          src={src}
          alt=""
          onError={() => {
            setFailed(true);
          }}
        />
      </div>
    </div>
  );
}

interface GameHeadProps {
  cover: ReactNode;
  children: ReactNode;
}

export function GameHead({ cover, children }: GameHeadProps) {
  return (
    <div className={styles.head}>
      <div className={styles.cover}>{cover}</div>
      <div className={styles.info}>{children}</div>
    </div>
  );
}

export function GameTitle({ children }: { children: ReactNode }) {
  return <h1 className={styles.title}>{children}</h1>;
}

export function GameLine({ children }: { children: ReactNode }) {
  return <p className={styles.line}>{children}</p>;
}

interface GameStatusButtonProps extends ComponentProps<"button"> {
  isNew: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Says what is chosen, where the small button on a cover could only hint at it. */
export function GameStatusButton({ isNew, children, ...props }: GameStatusButtonProps) {
  return (
    <button type="button" {...props} className={styles.statusButton}>
      {isNew ? <Plus aria-hidden="true" className={styles.statusIcon} /> : null}
      {children}
    </button>
  );
}

export function GameBody({ children }: { children: ReactNode }) {
  return <div className={styles.body}>{children}</div>;
}

export function GameColumn({ children }: { children: ReactNode }) {
  return <div className={styles.column}>{children}</div>;
}

export function GameFoot({ children }: { children: ReactNode }) {
  return <div className={styles.foot}>{children}</div>;
}

interface LongTextProps {
  children: string;
  moreLabel: string;
}

/** Cut to a few lines, with the button only when something is actually hidden. */
export function LongText({ children, moreLabel }: LongTextProps) {
  const text = useRef<HTMLParagraphElement>(null);
  const [isCut, setIsCut] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const element = text.current;
    if (!element || isOpen) return;
    const measure = () => {
      setIsCut(element.scrollHeight > element.clientHeight);
    };
    measure();
    // The same text takes more lines on a narrower screen.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [isOpen]);

  return (
    <div>
      <p ref={text} tabIndex={-1} className={isOpen ? styles.text : styles.textCut}>
        {children}
      </p>
      {isCut && !isOpen ? (
        <button
          type="button"
          className={styles.more}
          onClick={() => {
            setIsOpen(true);
            // The button is about to go, and focus must not fall out of the page with it.
            text.current?.focus();
          }}
        >
          {moreLabel}
        </button>
      ) : null}
    </div>
  );
}

interface NoteFieldProps extends Omit<ComponentProps<"textarea">, "className"> {
  label: string;
  invalid: boolean;
  /** What became of the text. */
  message: ReactNode;
  counter: string | null;
  /** Takes focus when the button that held it goes. */
  messageRef?: Ref<HTMLDivElement>;
}

export function NoteField({
  label,
  invalid,
  message,
  counter,
  messageRef,
  ...props
}: NoteFieldProps) {
  const id = useId();
  const messageId = useId();

  return (
    <div className={styles.note}>
      <label htmlFor={id} className={styles.noteLabel}>
        {label}
      </label>
      <textarea
        {...props}
        id={id}
        className={styles.noteInput}
        rows={5}
        aria-invalid={invalid || undefined}
        aria-describedby={messageId}
      />
      <div className={styles.noteFoot}>
        <div
          ref={messageRef}
          id={messageId}
          tabIndex={-1}
          aria-live="polite"
          className={styles.noteMessage}
        >
          {message}
        </div>
        {counter === null ? null : <span className={styles.noteCounter}>{counter}</span>}
      </div>
    </div>
  );
}

/** Holds the place of the page before anyone knows whether the game has a picture. */
export function GameSkeleton() {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      <div className={styles.head}>
        <div className={styles.cover}>
          <div className={styles.coverSkeleton} />
        </div>
        <div className={styles.info}>
          <div className={styles.titleSkeleton} />
          <div className={styles.lineSkeleton} />
          <div className={styles.buttonSkeleton} />
        </div>
      </div>
    </div>
  );
}
