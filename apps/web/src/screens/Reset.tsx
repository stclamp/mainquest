import { resetPasswordInput } from "@mainquest/contracts";
import { AuthTitle, Button, Form, FormMessage, PasswordField } from "@mainquest/ui";
import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { setSignedIn, setSignedOut, useApi } from "../auth/session.js";
import { useForm } from "../auth/useForm.js";
import { isInvalidLink, LinkGate } from "./LinkForm.js";
import { useTitle } from "./useTitle.js";

const route = getRouteApi("/reset/$token");

function ResetForm({ token }: { token: string }) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const router = useRouter();

  const form = useForm({
    initial: { password: "" },
    schema: resetPasswordInput.omit({ token: true }),
    invalid: () => t("form.password"),
    failure: t("reset.failed"),
    onSubmit: async (values) => {
      try {
        const user = await api.auth.resetPassword({ ...values, token });
        // The link may be opened in someone else's signed-in browser.
        setSignedOut(queryClient);
        setSignedIn(queryClient, user);
      } catch (error) {
        if (isInvalidLink(error)) return { text: t("link.invalid") };
        throw error;
      }
      router.history.push("/");
      return undefined;
    },
  });

  return (
    <Form onSubmit={form.onSubmit}>
      <PasswordField
        {...form.field("password")}
        label={t("reset.title")}
        showLabel={t("form.showPassword")}
        autoComplete="new-password"
        maxLength={128}
        autoFocus
      />
      <Button type="submit" variant="main" busy={form.busy}>
        {t("reset.submit")}
      </Button>
      <FormMessage>{form.message}</FormMessage>
    </Form>
  );
}

export function Reset() {
  const { t } = useTranslation();
  const { api } = useApi();
  const { token } = route.useParams();
  useTitle(t("reset.title"));

  return (
    <>
      <AuthTitle>{t("reset.title")}</AuthTitle>
      <LinkGate
        queryKey={["reset-preview", token]}
        rows={3}
        preview={() => api.auth.resetPreview({ token })}
      >
        <ResetForm token={token} />
      </LinkGate>
    </>
  );
}
