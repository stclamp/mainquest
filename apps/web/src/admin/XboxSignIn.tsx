import type { XboxSignInState } from "@mainquest/contracts";
import {
  DeviceCode,
  FormMessage,
  HiddenStatus,
  SettingRow,
  SettingRowNote,
  SettingRowText,
  TextButton,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { keysQuery, noticesQuery } from "./keys.js";

/** The site shown with the code, for people to type it on. */
const LINK_TEXT = "microsoft.com/link";

const isUnreachable = (error: unknown) =>
  error instanceof ORPCError && error.code === "XBOX_UNREACHABLE";

/** Said once, when the wait ends: the sign-in came, or the code ran out. */
function useOutcome(xbox: XboxSignInState) {
  const { t } = useTranslation();
  const before = useRef(xbox.state);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    const was = before.current;
    before.current = xbox.state;
    if (was !== "waiting" || xbox.state === "waiting") return;
    if (xbox.state === "signed_in") {
      setMessage(t("keys.xbox.signedInSpoken", { gamertag: xbox.gamertag ?? "" }));
    } else if (xbox.problem === "expired") setMessage(t("keys.xbox.expired"));
    else if (xbox.problem === "no_profile") setMessage(t("keys.xbox.noProfile"));
    else if (xbox.problem === "unreachable") setMessage(t("keys.xbox.unreachable"));
  }, [xbox.state, xbox.gamertag, xbox.problem, t]);

  return message;
}

/**
 * The admin's sign-in to Xbox with a spare account: a code to type at microsoft.com/link, which
 * the server waits for by itself. The list of keys asks again every 3 s meanwhile.
 */
export function XboxSignInEntry({ xbox }: { xbox: XboxSignInState }) {
  const { t, i18n } = useTranslation();
  const { api, queryClient } = useApi();
  const signInButton = useRef<HTMLButtonElement>(null);
  const code = useRef<HTMLSpanElement>(null);
  const [copied, setCopied] = useState<string>();
  const outcome = useOutcome(xbox);
  const title = t("keys.xbox.title");

  const update = (next: XboxSignInState) => {
    queryClient.setQueryData(keysQuery(api).queryKey, (keys) =>
      keys === undefined ? keys : { ...keys, xbox: next },
    );
    void queryClient.invalidateQueries({ queryKey: noticesQuery(api).queryKey });
  };
  const start = useMutation({
    mutationFn: () => api.admin.xboxSignIn(),
    onSuccess: (next) => {
      update(next);
      setCopied(undefined);
      // The code is what to read next; a screen reader says it letter by letter.
      requestAnimationFrame(() => code.current?.focus());
    },
  });
  const cancel = useMutation({
    mutationFn: () => api.admin.xboxSignInCancel(),
    onSuccess: (next) => {
      update(next);
      requestAnimationFrame(() => signInButton.current?.focus());
    },
  });

  const waiting = xbox.state === "waiting" && xbox.userCode !== null;
  const refused = xbox.state === "revoked" || xbox.state === "client_disabled";
  const date = (iso: string) =>
    new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long" }).format(new Date(iso));
  const value =
    xbox.state === "signed_in" && xbox.gamertag !== null && xbox.signedInAt !== null
      ? t("keys.xbox.signedIn", { gamertag: xbox.gamertag, date: date(xbox.signedInAt) })
      : waiting
        ? t("keys.xbox.waitingValue")
        : t("keys.xbox.none");
  const problem =
    xbox.state === "revoked"
      ? t("keys.xbox.revoked")
      : xbox.state === "client_disabled"
        ? t("keys.xbox.clientDisabled")
        : xbox.problem === "expired"
          ? t("keys.xbox.expired")
          : xbox.problem === "no_profile"
            ? t("keys.xbox.noProfile")
            : xbox.problem === "unreachable"
              ? t("keys.xbox.unreachable")
              : undefined;
  const signInText = t(xbox.state === "signed_in" ? "keys.xbox.signInAgain" : "keys.xbox.signIn");
  const failure = start.isError
    ? t(isUnreachable(start.error) ? "keys.xbox.unreachable" : "admin.actionFailed")
    : cancel.isError
      ? t("admin.actionFailed")
      : undefined;

  return (
    <>
      <SettingRow
        label={title}
        value={refused ? <FormMessage>{problem}</FormMessage> : value}
        actions={
          <>
            {waiting ? null : (
              <TextButton
                ref={signInButton}
                aria-label={`${signInText}: ${title}`}
                aria-disabled={start.isPending || undefined}
                onClick={() => {
                  if (!start.isPending) start.mutate();
                }}
              >
                {signInText}
              </TextButton>
            )}
            {/* Here rather than beside the list: only rows may sit in it. */}
            <HiddenStatus>{copied}</HiddenStatus>
            <HiddenStatus>{outcome}</HiddenStatus>
          </>
        }
      />
      {waiting && xbox.userCode !== null ? (
        <SettingRowNote>
          <DeviceCode
            instruction={
              <>
                {t("keys.xbox.openBefore")}
                <a
                  href={xbox.verificationUri ?? "https://www.microsoft.com/link"}
                  target="_blank"
                  rel="noreferrer"
                >
                  {LINK_TEXT}
                </a>
                {t("keys.xbox.openAfter")}
              </>
            }
            code={xbox.userCode}
            codeLabel={xbox.userCode.split("").join(" ")}
            codeRef={code}
            actions={
              <TextButton
                onClick={() => {
                  // Without a secure page the browser has no clipboard: say so instead of nothing.
                  void Promise.resolve()
                    .then(() => navigator.clipboard.writeText(xbox.userCode ?? ""))
                    .then(() => {
                      setCopied(t("keys.xbox.copied"));
                    })
                    .catch(() => {
                      setCopied(t("keys.xbox.copyFailed"));
                    });
                }}
              >
                {t("keys.xbox.copy")}
              </TextButton>
            }
            status={t("keys.xbox.waiting")}
            cancel={
              <TextButton
                aria-disabled={cancel.isPending || undefined}
                onClick={() => {
                  if (!cancel.isPending) cancel.mutate();
                }}
              >
                {t("admin.cancel")}
              </TextButton>
            }
          />
        </SettingRowNote>
      ) : null}
      {problem !== undefined && !refused && !waiting ? (
        <SettingRowNote>
          <SettingRowText>{problem}</SettingRowText>
        </SettingRowNote>
      ) : null}
      {failure === undefined ? null : (
        <SettingRowNote>
          <FormMessage>{failure}</FormMessage>
        </SettingRowNote>
      )}
    </>
  );
}
