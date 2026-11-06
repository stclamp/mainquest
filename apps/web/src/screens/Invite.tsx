import { acceptInviteInput } from "@mainquest/contracts";
import { Button, Field, Form, FormMessage, PageTitle, PasswordField } from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { setSignedIn, setSignedOut, useApi, useAuthState } from "../auth/session.js";
import { useForm } from "../auth/useForm.js";
import { isInvalidLink, LinkGate } from "./LinkForm.js";
import { useTitle } from "./useTitle.js";

const route = getRouteApi("/invite/$token");

function InviteForm({ token, onAccepted }: { token: string; onAccepted: () => void }) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const router = useRouter();

  const form = useForm({
    initial: { name: "", email: "", password: "" },
    // The token comes from the address, so it isn't one of the fields on screen.
    schema: acceptInviteInput.omit({ token: true }),
    invalid: (field) =>
      t(field === "name" ? "form.name" : field === "email" ? "form.email" : "form.password"),
    failure: t("invite.failed"),
    onSubmit: async (values) => {
      try {
        const user = await api.auth.acceptInvite({ ...values, token });
        onAccepted();
        setSignedIn(queryClient, user);
      } catch (error) {
        if (isInvalidLink(error)) return { text: t("link.invalid") };
        if (error instanceof ORPCError && error.code === "EMAIL_TAKEN") {
          return { field: "email", text: t("invite.emailTaken") };
        }
        throw error;
      }
      router.history.push("/");
      return undefined;
    },
  });

  return (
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
        {t("invite.submit")}
      </Button>
      <FormMessage>{form.message}</FormMessage>
    </Form>
  );
}

function SignedInNotice({ email, onSignedOut }: { email: string; onSignedOut: () => void }) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setBusy(true);
    setFailed(false);
    try {
      await api.auth.signOut();
      setSignedOut(queryClient);
      onSignedOut();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p>{t("invite.signedInAs", { email })}</p>
      <Button variant="main" busy={busy} onClick={() => void signOut()}>
        {t("invite.signOut")}
      </Button>
      <FormMessage>{failed ? t("form.saveFailed") : undefined}</FormMessage>
    </>
  );
}

export function Invite() {
  const { t } = useTranslation();
  const { api } = useApi();
  const { token } = route.useParams();
  const state = useAuthState();
  // Set before the session changes, so that the notice never flashes on the way out.
  const [showsForm, setShowsForm] = useState(false);
  useTitle(t("invite.title"));

  return (
    <>
      <PageTitle>{t("invite.heading")}</PageTitle>
      {state?.user && !showsForm ? (
        <SignedInNotice
          email={state.user.email}
          onSignedOut={() => {
            setShowsForm(true);
          }}
        />
      ) : (
        <LinkGate
          queryKey={["invite-preview", token]}
          rows={6}
          preview={() => api.auth.invitePreview({ token })}
        >
          <InviteForm
            token={token}
            onAccepted={() => {
              setShowsForm(true);
            }}
          />
        </LinkGate>
      )}
    </>
  );
}
