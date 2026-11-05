import { signInInput } from "@mainquest/contracts";
import { Button, Field, Form, FormMessage, HiddenTitle, Hint, PasswordField } from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { getRouteApi, useRouter, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { safeNext } from "../auth/redirect.js";
import { setSignedIn, useApi } from "../auth/session.js";
import { useForm } from "../auth/useForm.js";
import { useTitle } from "./useTitle.js";

const route = getRouteApi("/login");

export function Login() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const router = useRouter();
  const { next } = route.useSearch();
  const sessionMayRemain = useRouterState({ select: (s) => s.location.state.signOutFailed });
  useTitle(t("login.title"));

  const form = useForm({
    initial: { email: "", password: "" },
    schema: signInInput,
    invalid: (field) => t(field === "email" ? "form.email" : "form.passwordRequired"),
    failure: t("login.failed"),
    onSubmit: async (values) => {
      try {
        setSignedIn(queryClient, await api.auth.signIn(values));
      } catch (error) {
        if (error instanceof ORPCError && error.code === "INVALID_CREDENTIALS") {
          return { field: "password", text: t("login.invalid") };
        }
        if (error instanceof ORPCError && error.code === "TOO_MANY_ATTEMPTS") {
          const { retryAfterSeconds } = error.data as { retryAfterSeconds: number };
          return { text: t("login.tooMany", { count: Math.ceil(retryAfterSeconds / 60) }) };
        }
        throw error;
      }
      router.history.push(safeNext(next));
      return undefined;
    },
  });

  return (
    <>
      <HiddenTitle>{t("login.title")}</HiddenTitle>
      <Form onSubmit={form.onSubmit}>
        <Field
          {...form.field("email")}
          label={t("form.emailLabel")}
          type="email"
          autoComplete="email"
          maxLength={254}
          autoFocus
        />
        <PasswordField
          {...form.field("password")}
          label={t("form.passwordLabel")}
          showLabel={t("form.showPassword")}
          autoComplete="current-password"
          maxLength={128}
        />
        <Button type="submit" variant="main" busy={form.busy}>
          {t("login.submit")}
        </Button>
        <FormMessage>
          {form.message ?? (sessionMayRemain ? t("login.sessionMayRemain") : undefined)}
        </FormMessage>
        <Hint>{t("login.forgot")}</Hint>
      </Form>
    </>
  );
}
