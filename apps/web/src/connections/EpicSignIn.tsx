import { EPIC_TEXT_MAX_LENGTH } from "@mainquest/contracts";
import { parseEpicSignIn } from "@mainquest/domain";
import { Button, ButtonLink, Form, FormMessage, Hint, Steps, TextAreaField } from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { reloadListsNextTime } from "../library/queries.js";
import { browserTimeZone } from "./format.js";
import { connectionsOptions, setConnection } from "./queries.js";

// The client ID of Epic's own launcher, public and the same for everyone: it only says which
// page to show after the sign-in, the one with the code.
const SIGN_IN_URL = `https://www.epicgames.com/id/login?${new URLSearchParams({
  redirectUrl:
    "https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a&responseType=code",
}).toString()}`;

/** What is wrong with the text pasted, or undefined when the text isn't the reason. */
function textProblem(t: TFunction, error: unknown): string | undefined {
  if (!(error instanceof ORPCError)) return undefined;
  switch (error.code) {
    case "INVALID_TEXT":
      return t("connections.epicSignIn.invalid");
    case "NOT_SIGNED_IN":
      return t("connections.epicSignIn.notSignedIn");
    case "CODE_EXPIRED":
      return t("connections.epicSignIn.codeExpired");
    case "OTHER_ACCOUNT":
      return t("connections.epicSignIn.otherAccount", {
        name: (error.data as { name: string }).name,
      });
    default:
      return undefined;
  }
}

function otherProblem(t: TFunction, error: unknown): string {
  if (error instanceof ORPCError && error.code === "EPIC_UNREACHABLE") {
    return t("connections.epicSignIn.unreachable");
  }
  if (error instanceof ORPCError && error.code === "SIGN_IN_DISABLED") {
    return t("connections.signInDisabled");
  }
  return t("connections.failed");
}

/**
 * Epic only sends people back to its own pages, so the person copies the page with the one-time
 * code and pastes it here. Serves the first sign-in and a new one after the old one ended.
 */
export function EpicSignIn() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [text, setText] = useState("");
  const [textError, setTextError] = useState<string>();
  const form = useRef<HTMLFormElement>(null);

  const refuse = (message: string) => {
    setTextError(message);
    form.current?.querySelector("textarea")?.focus();
  };
  const connect = useMutation({
    mutationFn: (value: string) =>
      api.connections.connectEpic({ text: value, timeZone: browserTimeZone() }),
    onSuccess: (connection) => {
      setConnection(queryClient, "epic", connection);
      reloadListsNextTime(queryClient);
      void queryClient.invalidateQueries({ queryKey: connectionsOptions(api).queryKey });
    },
    onError: (error) => {
      const problem = textProblem(t, error);
      if (problem !== undefined) refuse(problem);
    },
  });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // Checked here first, so that text without a code never leaves the browser.
    const parsed = parseEpicSignIn(text);
    if (parsed.kind !== "code") {
      connect.reset();
      refuse(
        t(
          parsed.kind === "invalid"
            ? "connections.epicSignIn.invalid"
            : "connections.epicSignIn.notSignedIn",
        ),
      );
      return;
    }
    setTextError(undefined);
    // Only the code goes out: the rest of what was pasted is of no use to the server.
    connect.mutate(parsed.code);
  }

  const failure =
    connect.isError && textProblem(t, connect.error) === undefined
      ? otherProblem(t, connect.error)
      : null;

  return (
    <Form ref={form} onSubmit={submit}>
      <Steps>
        <li>
          <p>{t("connections.epicSignIn.copyStep")}</p>
          <ButtonLink
            href={SIGN_IN_URL}
            target="_blank"
            rel="noreferrer"
            aria-label={t("connections.epicSignIn.openSpoken")}
          >
            {t("connections.epicSignIn.open")}
          </ButtonLink>
        </li>
        <li>
          <TextAreaField
            label={t("connections.epicSignIn.pasteStep")}
            value={text}
            error={textError}
            rows={3}
            maxLength={EPIC_TEXT_MAX_LENGTH}
            autoComplete="off"
            autoCapitalize="none"
            // Some browsers send the text they check for spelling to a server of their own.
            spellCheck={false}
            onChange={({ target }) => {
              setText(target.value);
            }}
          />
        </li>
      </Steps>
      <Button type="submit" variant="main" busy={connect.isPending}>
        {t("connections.connect")}
      </Button>
      <FormMessage>{failure}</FormMessage>
      <Hint>{t("connections.epicSignIn.consent")}</Hint>
    </Form>
  );
}
