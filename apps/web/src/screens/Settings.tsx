import { changeEmailInput, changePasswordInput, updateProfileInput } from "@mainquest/contracts";
import {
  Button,
  Field,
  Form,
  FormColumn,
  FormMessage,
  FormSection,
  PasswordField,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { setSignedIn, useApi, useUser } from "../auth/session.js";
import { useForm } from "../auth/useForm.js";
import { Page } from "./Page.js";

const isRefused = (error: unknown, code: string) =>
  error instanceof ORPCError && error.code === code;

function Profile() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const user = useUser();
  const form = useForm({
    initial: { name: user.name },
    schema: updateProfileInput,
    invalid: () => t("form.name"),
    failure: t("settings.saveFailed"),
    success: t("settings.saved"),
    onSubmit: async (values) => {
      setSignedIn(queryClient, await api.auth.updateProfile(values));
      return undefined;
    },
  });

  return (
    <FormSection title={t("settings.profile")}>
      <Form onSubmit={form.onSubmit}>
        <Field
          {...form.field("name")}
          label={t("form.nameLabel")}
          autoComplete="name"
          maxLength={50}
        />
        <Button type="submit" busy={form.busy}>
          {t("settings.saveName")}
        </Button>
        <FormMessage>{form.message}</FormMessage>
      </Form>
    </FormSection>
  );
}

function Email() {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const user = useUser();
  const form = useForm({
    initial: { newEmail: user.email, currentPassword: "" },
    schema: changeEmailInput,
    invalid: (field) => t(field === "newEmail" ? "form.email" : "form.passwordRequired"),
    failure: t("settings.saveFailed"),
    success: t("settings.saved"),
    onSubmit: async (values) => {
      try {
        setSignedIn(queryClient, await api.auth.changeEmail(values));
      } catch (error) {
        if (isRefused(error, "WRONG_PASSWORD")) {
          return { field: "currentPassword", text: t("settings.wrongPassword") };
        }
        if (isRefused(error, "EMAIL_TAKEN")) {
          return { field: "newEmail", text: t("settings.emailTaken") };
        }
        throw error;
      }
      form.setValues({ ...values, currentPassword: "" });
      return undefined;
    },
  });

  return (
    <FormSection title={t("settings.email")}>
      <Form onSubmit={form.onSubmit}>
        <Field
          {...form.field("newEmail")}
          label={t("settings.newEmail")}
          type="email"
          autoComplete="email"
          maxLength={254}
        />
        <PasswordField
          {...form.field("currentPassword")}
          label={t("settings.currentPassword")}
          showLabel={t("form.showPassword")}
          autoComplete="current-password"
          maxLength={128}
        />
        <Button type="submit" busy={form.busy}>
          {t("settings.saveEmail")}
        </Button>
        <FormMessage>{form.message}</FormMessage>
      </Form>
    </FormSection>
  );
}

function Password() {
  const { t } = useTranslation();
  const { api } = useApi();
  const form = useForm({
    initial: { currentPassword: "", newPassword: "" },
    schema: changePasswordInput,
    invalid: (field) => t(field === "newPassword" ? "form.password" : "form.passwordRequired"),
    failure: t("settings.saveFailed"),
    success: t("settings.passwordChanged"),
    onSubmit: async (values) => {
      try {
        await api.auth.changePassword(values);
      } catch (error) {
        if (isRefused(error, "WRONG_PASSWORD")) {
          return { field: "currentPassword", text: t("settings.wrongPassword") };
        }
        throw error;
      }
      form.setValues({ currentPassword: "", newPassword: "" });
      return undefined;
    },
  });

  return (
    <FormSection title={t("settings.password")}>
      <Form onSubmit={form.onSubmit}>
        <PasswordField
          {...form.field("currentPassword")}
          label={t("settings.currentPassword")}
          showLabel={t("form.showPassword")}
          autoComplete="current-password"
          maxLength={128}
        />
        <PasswordField
          {...form.field("newPassword")}
          label={t("settings.newPassword")}
          showLabel={t("form.showPassword")}
          autoComplete="new-password"
          maxLength={128}
        />
        <Button type="submit" busy={form.busy}>
          {t("settings.savePassword")}
        </Button>
        <FormMessage>{form.message}</FormMessage>
      </Form>
    </FormSection>
  );
}

function Devices() {
  const { t } = useTranslation();
  const { api } = useApi();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  async function signOutOthers() {
    setBusy(true);
    setMessage(undefined);
    try {
      const { revoked } = await api.auth.revokeOtherSessions();
      setMessage(t(revoked === 0 ? "settings.noOtherDevices" : "settings.devicesSignedOut"));
    } catch {
      setMessage(t("settings.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormSection title={t("settings.devices")}>
      <Button busy={busy} onClick={() => void signOutOthers()}>
        {t("settings.signOutOthers")}
      </Button>
      <FormMessage>{message}</FormMessage>
    </FormSection>
  );
}

export function Settings() {
  const { t } = useTranslation();

  return (
    <Page title={t("nav.settings")}>
      <FormColumn>
        <Profile />
        <Email />
        <Password />
        <Devices />
      </FormColumn>
    </Page>
  );
}
