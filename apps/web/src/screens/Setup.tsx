import { createFirstAdminInput } from "@mainquest/contracts";
import { Button, Field, Form, FormMessage, HiddenTitle, PasswordField } from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { setSignedIn, setSignedOut, useApi } from "../auth/session.js";
import { useForm } from "../auth/useForm.js";
import { useTitle } from "./useTitle.js";

export function Setup() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const router = useRouter();
  useTitle(t("setup.title"));

  const form = useForm({
    initial: { name: "", email: "", password: "" },
    schema: createFirstAdminInput,
    invalid: (field) =>
      t(field === "name" ? "form.name" : field === "email" ? "form.email" : "form.password"),
    failure: t("form.saveFailed"),
    onSubmit: async (values) => {
      try {
        setSignedIn(queryClient, await api.auth.createFirstAdmin(values));
        router.history.push("/");
      } catch (error) {
        if (error instanceof ORPCError && error.code === "ALREADY_SET_UP") {
          setSignedOut(queryClient);
          router.history.push("/login");
          return undefined;
        }
        throw error;
      }
      return undefined;
    },
  });

  return (
    <>
      <HiddenTitle>{t("setup.title")}</HiddenTitle>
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
