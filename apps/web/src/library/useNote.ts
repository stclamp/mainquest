import { NOTE_MAX_LENGTH } from "@mainquest/contracts";
import { ORPCError } from "@orpc/client";
import { useEffect, useRef, useState } from "react";
import { useApi } from "../auth/session.js";
import { entryKey, type LibraryEntry } from "./queries.js";
import { useReportSaveFailed } from "./SaveNotice.js";

const SAVE_PAUSE_MS = 1000;

export type NoteState = "idle" | "saved" | "failed";

/**
 * Keeps a note as it is typed: saved after a pause, on leaving the field and on leaving the
 * page. What the field holds always wins, so a refused save loses nothing while it is open.
 */
export function useNote(gameId: string, stored: string) {
  const { api, queryClient } = useApi();
  const reportSaveFailed = useReportSaveFailed();
  const [text, setText] = useState(stored);
  const [state, setState] = useState<NoteState>("idle");
  const latest = useRef(stored);
  const sent = useRef(stored);
  const confirmed = useRef(stored);
  const isTouched = useRef(false);
  const isSending = useRef(false);
  const isOnScreen = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Another device may have written something, until someone starts typing here.
  useEffect(() => {
    if (isTouched.current) return;
    latest.current = stored;
    sent.current = stored;
    confirmed.current = stored;
    setText(stored);
  }, [stored]);

  const save = useRef<(keepalive: boolean) => void>(() => undefined);
  useEffect(() => {
    save.current = (keepalive) => {
      clearTimeout(timer.current);
      const note = latest.current;
      if (note.length > NOTE_MAX_LENGTH) {
        // Removing the game takes the field too, and then there is nothing left to save.
        if (!isOnScreen.current && queryClient.getQueryData(entryKey(gameId))) reportSaveFailed();
        return;
      }
      if (note === sent.current) return;
      // One at a time, or an older text could arrive last. A page going away can't wait.
      if (isSending.current && !keepalive) return;
      sent.current = note;
      isSending.current = true;
      api.library
        .setNote({ gameId, note }, keepalive ? { context: { keepalive } } : {})
        .then(({ updatedAt }) => {
          isSending.current = false;
          confirmed.current = note;
          queryClient.setQueryData<LibraryEntry>(entryKey(gameId), (entry) =>
            entry ? { ...entry, note, updatedAt } : entry,
          );
          if (!isOnScreen.current) return;
          if (latest.current === note) setState("saved");
          else save.current(false);
        })
        .catch((error: unknown) => {
          isSending.current = false;
          // A newer text has gone since, and its own answer is the one that counts.
          if (sent.current !== note) return;
          sent.current = confirmed.current;
          // The field went back to what the server holds, so nothing is missing.
          if (latest.current === confirmed.current) {
            if (isOnScreen.current) setState("idle");
            return;
          }
          if (isOnScreen.current) setState("failed");
          // Leaving the field to remove the game races the removal, and the note went with it.
          else if (!(error instanceof ORPCError && error.code === "ENTRY_NOT_FOUND")) {
            reportSaveFailed();
          }
        });
    };
  }, [api, gameId, queryClient, reportSaveFailed]);

  useEffect(() => {
    isOnScreen.current = true;
    const leave = () => {
      save.current(true);
    };
    const hide = () => {
      if (document.visibilityState === "hidden") leave();
    };
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hide);
    return () => {
      isOnScreen.current = false;
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hide);
      leave();
    };
  }, []);

  return {
    text,
    state,
    isTooLong: text.length > NOTE_MAX_LENGTH,
    change: (next: string) => {
      isTouched.current = true;
      latest.current = next;
      setText(next);
      setState("idle");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        save.current(false);
      }, SAVE_PAUSE_MS);
    },
    saveNow: () => {
      save.current(false);
    },
  };
}
