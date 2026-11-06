import { Button, Field, Hint } from "@mainquest/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const COPIED_FOR_MS = 2000;

/** Lets someone copy a link that the server will never show again. */
export function LinkBox({ url, note }: { url: string; note: string }) {
  const { t } = useTranslation();
  const [isCopied, setIsCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Browsers only offer the clipboard on https, and a home server is often on http.
  const canCopy = (navigator.clipboard as Clipboard | undefined) !== undefined;

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    await navigator.clipboard.writeText(url);
    setIsCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setIsCopied(false);
    }, COPIED_FOR_MS);
  }

  return (
    <>
      <Field
        label={t("admin.linkLabel")}
        value={url}
        readOnly
        autoFocus
        onFocus={(event) => {
          event.currentTarget.select();
        }}
      />
      {canCopy ? (
        <Button onClick={() => void copy()}>
          <span aria-live="polite">{t(isCopied ? "admin.copied" : "admin.copy")}</span>
        </Button>
      ) : null}
      <Hint>{note}</Hint>
    </>
  );
}
