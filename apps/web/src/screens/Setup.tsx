import { createFirstAdminInput } from "@mainquest/contracts";
import type { KeyProvider } from "@mainquest/contracts";
import {
  AuthTitle,
  Button,
  Field,
  Form,
  FormMessage,
  HiddenTitle,
  PasswordField,
  Skeleton,
  TextButton,
  TextLink,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { keysQuery, IgdbKeyForm, SteamKeyForm } from "../admin/keys.js";
import { setAuthState, setSetupDone, setSignedOut, useApi, useAuthState } from "../auth/session.js";
import { useForm } from "../auth/useForm.js";
import { useTitle } from "./useTitle.js";

const GUIDE_URL = "https://github.com/stclamp/mainquest/blob/main/docs/self-hosting.md#api-keys";

function AccountStep() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const router = useRouter();

  const form = useForm({
    initial: { name: "", email: "", password: "" },
    schema: createFirstAdminInput,
    invalid: (field) =>
      t(field === "name" ? "form.name" : field === "email" ? "form.email" : "form.password"),
    failure: t("form.saveFailed"),
    onSubmit: async (values) => {
      try {
        await api.auth.createFirstAdmin(values);
      } catch (error) {
        if (error instanceof ORPCError && error.code === "ALREADY_SET_UP") {
          // Someone else got there first, so what this tab knows about the server is old.
          setSignedOut(queryClient);
          setAuthState(queryClient, await api.auth.state());
          router.history.push("/login");
          return undefined;
        }
        throw error;
      }
      // The server decides what is next: keys set in the environment leave no steps.
      const state = await api.auth.state();
      setAuthState(queryClient, state);
      if (state.setup === "done") router.history.push("/");
      return undefined;
    },
  });

  return (
    <>
      {/* No step number here: keys set in the environment shorten the rest, and only the server knows. */}
      <AuthTitle>{t("setup.accountTitle")}</AuthTitle>
      <Form onSubmit={form.onSubmit}>
        <Field
          {...form.field("name")}
          label={t("form.nameLabel")}
          autoComplete="name"
          maxLength={50}
          autoFocus
        />
        <Field
          {...form.field("email")}
          label={t("form.emailLabel")}
          type="email"
          autoComplete="email"
          maxLength={254}
        />
        <PasswordField
          {...form.field("password")}
          label={t("form.passwordLabel")}
          showLabel={t("form.showPassword")}
          autoComplete="new-password"
          maxLength={128}
        />
        <Button type="submit" variant="main" busy={form.busy}>
          {t("setup.submit")}
        </Button>
        <FormMessage>{form.message}</FormMessage>
      </Form>
    </>
  );
}

/** The PlayStation token is optional, so the first start doesn't ask for it. */
type SetupProvider = Exclude<KeyProvider, "psn">;

interface KeyStepProps {
  provider: SetupProvider;
  number: number;
  total: number;
  onNext: () => Promise<void>;
}

function KeyStep({ provider, number, total, onNext }: KeyStepProps) {
  const { t } = useTranslation();
  // A key saved unchecked stops here, or the warning about it would vanish with the step.
  const [needsContinue, setNeedsContinue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const KeyForm = provider === "igdb" ? IgdbKeyForm : SteamKeyForm;

  async function next() {
    setBusy(true);
    setFailed(false);
    try {
      await onNext();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <>
      <AuthTitle step={t("setup.step", { number, total })}>{t(`keys.${provider}.title`)}</AuthTitle>
      <TextLink href={GUIDE_URL} target="_blank" rel="noreferrer">
        {t(`setup.${provider}Guide`)}
      </TextLink>
      <KeyForm
        autoFocus
        onSaved={(verified) => {
          if (verified) void next();
          else setNeedsContinue(true);
        }}
        actions={(saving) =>
          needsContinue ? (
            <Button variant="main" busy={busy} onClick={() => void next()}>
              {t("setup.continue")}
            </Button>
          ) : (
            <>
              <Button type="submit" variant="main" busy={saving || busy}>
                {t("setup.saveAndContinue")}
              </Button>
              <Button busy={saving || busy} onClick={() => void next()}>
                {t("setup.skip")}
              </Button>
            </>
          )
        }
      />
      <FormMessage>{failed ? t("form.saveFailed") : undefined}</FormMessage>
    </>
  );
}

function Waiting() {
  const { t } = useTranslation();

  return (
    <>
      <HiddenTitle>{t("setup.title")}</HiddenTitle>
      <Skeleton rows={3} />
    </>
  );
}

function KeySteps() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const router = useRouter();
  const state = useAuthState();
  const keys = useQuery(keysQuery(api));
  // Fixed on arrival, or saving a key would shift the steps under the person.
  const [steps, setSteps] = useState<SetupProvider[]>();
  const [index, setIndex] = useState(0);

  if (keys.isError && !steps) {
    return (
      <>
        <HiddenTitle>{t("setup.title")}</HiddenTitle>
        <FormMessage>{t("admin.loadFailed")}</FormMessage>
        <TextButton onClick={() => void keys.refetch()}>{t("error.retry")}</TextButton>
      </>
    );
  }
  if (!keys.data) return <Waiting />;

  if (!steps) {
    const shown = (["igdb", "steam"] as const).filter((key) => keys.data[key] !== "environment");
    const firstOpen = shown.findIndex((key) => keys.data[key] !== "stored");
    setSteps(shown);
    // All saved means only finishing failed, and the last step can do that again.
    setIndex(firstOpen === -1 ? shown.length - 1 : firstOpen);
    return <Waiting />;
  }

  async function next() {
    if (index + 1 < (steps?.length ?? 0)) {
      setIndex(index + 1);
      return;
    }
    await api.admin.finishSetup();
    if (state?.user) setSetupDone(queryClient, state.user);
    router.history.push("/");
  }

  const provider = steps[index];
  if (!provider) return null;
  return (
    <KeyStep
      key={provider}
      provider={provider}
      // The account was the first step, and the total counts it too.
      number={index + 2}
      total={steps.length + 1}
      onNext={next}
    />
  );
}

export function Setup() {
  const { t } = useTranslation();
  const state = useAuthState();
  useTitle(t("setup.title"));

  return state?.setup === "keys" ? <KeySteps /> : <AccountStep />;
}
