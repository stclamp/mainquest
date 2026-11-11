import { Plus } from "iconoir-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ComponentProps, CSSProperties, ReactNode, Ref } from "react";
import styles from "./Game.module.css";

/** Colours the whole window behind the page, past the content column. */
export function GameTint({ color }: { color: string | undefined }) {
  return <div className={styles.tint} style={color ? { background: color } : undefined} />;
}

/** Makes the whole picture a target for a pointer, without a second link for readers. */
export function SpotlightFill(props: ComponentProps<"a">) {
  return <a {...props} className={styles.spotlightFill} aria-hidden="true" tabIndex={-1} />;
}

interface HeroProps {
  /** A frame from the game. Without one, the strip is filled with the tint. */
  src: string | null;
  tint?: string | undefined;
  size: "page" | "home";
  /** Laid over the picture. */
  fill?: ReactNode;
  children: ReactNode;
}

/**
 * The picture is sized by the window and not by the content column, so that it reaches both
 * edges and runs under the header. It sits behind the header because nothing above it is
 * positioned. Unlike 100vw this leaves out the scrollbar, which would scroll the page sideways.
 */
export function Hero({ src, tint, size, fill, children }: HeroProps) {
  const [failed, setFailed] = useState(false);
  const shown = src !== null && !failed;

  return (
    <div
      className={size === "home" ? styles.heroHome : styles.hero}
      style={
        tint
          ? ({
              "--hero-tint": tint,
              "--hero-fill": `color-mix(in srgb, ${tint} 90%, white)`,
            } as CSSProperties)
          : undefined
      }
      data-hero=""
    >
      <div className={shown ? styles.heroFill : styles.heroPlain}>
        {shown ? (
          <img
            className={styles.heroImage}
            src={src}
            alt=""
            onError={() => {
              setFailed(true);
            }}
          />
        ) : null}
        {fill}
      </div>
      <div className={styles.heroBody}>{children}</div>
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

interface GameNameProps {
  name: string;
  logoUrl: string | null;
  /** The page's own heading, or a mere label on the home screen. */
  heading?: boolean;
  size?: "page" | "home";
}

const LONG_NAME = 40;

/** A logo says the name in the game's own lettering, and the heading stays for readers. */
export function GameName({ name, logoUrl, heading = true, size = "page" }: GameNameProps) {
  const [failed, setFailed] = useState(false);
  const Tag = heading ? "h1" : "p";
  const hasLogo = logoUrl !== null && !failed;

  return (
    <>
      <Tag
        className={
          hasLogo ? styles.hidden : name.length > LONG_NAME ? styles.nameLong : styles.name
        }
      >
        {name}
      </Tag>
      {hasLogo ? (
        <img
          className={size === "home" ? styles.logoHome : styles.logo}
          src={logoUrl}
          alt=""
          onError={() => {
            setFailed(true);
          }}
        />
      ) : null}
    </>
  );
}

export function GameFacts({ children }: { children: ReactNode }) {
  return <div className={styles.facts}>{children}</div>;
}

export function PlatformWord(props: ComponentProps<"span">) {
  return <span {...props} className={styles.platformWord} />;
}

export function GameActions({ children }: { children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}

interface GameStatusButtonProps extends ComponentProps<"button"> {
  isNew: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function GameStatusButton({ isNew, children, ...props }: GameStatusButtonProps) {
  return (
    <button type="button" {...props} className={styles.statusButton}>
      {isNew ? <Plus aria-hidden="true" className={styles.statusIcon} /> : null}
      {children}
    </button>
  );
}

export function SpotlightLink(props: ComponentProps<"a">) {
  return <a {...props} className={styles.spotlight} />;
}

export function SpotlightCaption({ children }: { children: ReactNode }) {
  return <p className={styles.spotlightCaption}>{children}</p>;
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
      <div className={styles.hero}>
        <div className={styles.heroBody}>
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
      </div>
    </div>
  );
}

export interface TrophyLine {
  text: string;
  /** What a screen reader says: "46 percent" rather than a sign it may skip. */
  label: string;
  /** The full list further down the page. */
  href?: string;
}

/**
 * Imported hours, each service's share of them, the day their history starts — the past
 * before it can't be known — and the trophies. A PS3 game has trophies and no hours.
 */
export function GamePlaytime({
  hours,
  sources = null,
  history,
  trophies = [],
}: {
  hours: string | null;
  sources?: string | null;
  history: string | null;
  trophies?: TrophyLine[];
}) {
  return (
    <div className={styles.playtime}>
      {hours === null ? null : <p className={styles.playtimeHours}>{hours}</p>}
      {sources === null ? null : <p className={styles.playtimeHistory}>{sources}</p>}
      {trophies.map(({ text, label, href }) => (
        <p key={text} className={styles.playtimeTrophies}>
          {href === undefined ? (
            <span aria-label={label}>{text}</span>
          ) : (
            <a href={href} className={styles.playtimeLink} aria-label={label}>
              {text}
            </a>
          )}
        </p>
      ))}
      {history === null ? null : <p className={styles.playtimeHistory}>{history}</p>}
    </div>
  );
}
