import { KEY_CHECK_TIMEOUT_MS } from "../../providers/key-check.js";
import { XboxNoProfileError, XboxSignInError } from "../../providers/xbox.js";
import type { XboxClient } from "../../providers/xbox.js";
import type { KeyStore, XboxSignInState } from "../admin/keys.js";
import { DeferJobError, PermanentJobError } from "../jobs/index.js";
import type { JobContext, Jobs } from "../jobs/index.js";

// Microsoft asks for this much more time between questions when it says to slow down.
const SLOW_DOWN_S = 5;
const DEDUPE_KEY = "xbox.signIn";

interface XboxSignInOptions {
  xbox: Pick<XboxClient, "requestCode" | "pollCode" | "finishSignIn" | "forget">;
  keys: Pick<
    KeyStore,
    | "xboxPending"
    | "xboxState"
    | "startXboxSignIn"
    | "endXboxSignIn"
    | "saveXboxSignIn"
    | "markXboxRefused"
  >;
  jobs: Pick<Jobs, "enqueue">;
  now: () => Date;
  /** Every Xbox connection the old sign-in's end stopped can sync again. */
  onSignedIn: () => void;
}

/**
 * The admin signs in with a short code at microsoft.com/link, and a background job asks
 * Microsoft, one question per run, until the sign-in comes, the code runs out or the admin
 * gives up.
 */
export function createXboxSignIn({ xbox, keys, jobs, now, onSignedIn }: XboxSignInOptions) {
  const later = (seconds: number) => new Date(now().getTime() + seconds * 1000);

  return {
    /** A code to type, the same one again while it holds; `unreachable` when none came in 5 s. */
    async start(): Promise<XboxSignInState | "unreachable"> {
      if (keys.xboxPending(now()) !== undefined) return keys.xboxState(now());
      let code;
      try {
        code = await xbox.requestCode(AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS));
      } catch (error) {
        if (error instanceof XboxSignInError) keys.markXboxRefused(error.kind, undefined);
        return "unreachable";
      }
      keys.startXboxSignIn({ ...code, expiresAt: code.expiresAt.toISOString() });
      jobs.enqueue("xbox.signIn", {}, { runAt: later(code.interval), dedupeKey: DEDUPE_KEY });
      return keys.xboxState(now());
    },

    cancel(): XboxSignInState {
      keys.endXboxSignIn();
      return keys.xboxState(now());
    },

    async poll(job: JobContext): Promise<void> {
      const pending = keys.xboxPending(now());
      if (pending === undefined) {
        // Ran out, or the admin gave up: only the first is worth telling them about.
        if (keys.xboxState(now()).problem === "expired") keys.endXboxSignIn("expired");
        return;
      }
      let answer;
      try {
        answer = await xbox.pollCode(pending.deviceCode, job.signal);
      } catch (error) {
        if (error instanceof XboxSignInError) {
          keys.endXboxSignIn();
          keys.markXboxRefused(error.kind, undefined);
          throw new PermanentJobError(error.message);
        }
        if (job.signal.aborted) throw error;
        // Microsoft's trouble, not the admin's: the code still holds, so ask again.
        throw new DeferJobError(later(pending.interval), false);
      }
      switch (answer.state) {
        case "pending":
          throw new DeferJobError(later(pending.interval), false);
        case "slow_down":
          throw new DeferJobError(later(pending.interval + SLOW_DOWN_S), false);
        case "expired":
          keys.endXboxSignIn("expired");
          return;
        case "declined":
          keys.endXboxSignIn();
          return;
        case "signed_in":
          break;
      }
      // The admin gave up while Microsoft answered.
      if (keys.xboxPending(now())?.deviceCode !== pending.deviceCode) {
        xbox.forget();
        return;
      }
      let gamertag: string;
      try {
        ({ gamertag } = await xbox.finishSignIn(job.signal));
      } catch (error) {
        xbox.forget();
        if (error instanceof XboxNoProfileError) {
          keys.endXboxSignIn("no_profile");
          return;
        }
        // The code is used up, so the admin has to start again, and is told why.
        keys.endXboxSignIn("unreachable");
        throw new PermanentJobError(error instanceof Error ? error.message : "Xbox sign-in failed");
      }
      keys.saveXboxSignIn(answer.refreshToken, gamertag, now());
      onSignedIn();
    },
  };
}

export type XboxSignIn = ReturnType<typeof createXboxSignIn>;
