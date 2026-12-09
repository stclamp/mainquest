import {
  changeEmailInput,
  changePasswordInput,
  LANGUAGES,
  updateProfileInput,
  type Language,
} from "@mainquest/contracts";
import {
  Button,
  Dialog,
  Field,
  Form,
  FormMessage,
  PasswordField,
  SettingRow,
  SettingRows,
  SettingSelect,
  TextButton,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { setSignedIn, setUser, useApi, useUser } from "../auth/session.js";
import { useForm } from "../auth/useForm.js";
import {
  browserLanguage,
  currentLanguage,
  followAccount,
  LANGUAGE_NAMES,
  setLanguage,
} from "../i18n.js";
import { SettingsPage } from "./SettingsPage.js";

const PASSWORD_MASK = "••••••••••••";

const isRefused = (error: unknown, code: string): error is ORPCError<string, unknown> =>
  error instanceof ORPCError && error.code === code;

const minutesToWait = (error: ORPCError<string, unknown>) =>
  Math.ceil((error.data as { retryAfterSeconds: number }).retryAfterSeconds / 60);

interface EditFormProps {
  onSaved: () => void;
  onCancel: () => void;
}

function FormButtons({
  label,
  busy,
  message,
  onCancel,
}: {
  label: string;
  busy: boolean;
  message: string | undefined;
  onCancel: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <Button type="submit" variant="main" busy={busy}>
        {label}
      </Button>
      <Button onClick={onCancel}>{t("admin.cancel")}</Button>
      <FormMessage>{message}</FormMessage>
    </>
  );
}

function NameForm({ onSaved, onCancel }: EditFormProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const user = useUser();
  const form = useForm({
    initial: { name: user.name },
    schema: updateProfileInput,
    invalid: () => t("form.name"),
    failure: t("settings.saveFailed"),
    onSubmit: async (values) => {
      setSignedIn(queryClient, await api.auth.updateProfile(values));
      onSaved();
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
      />
      <FormButtons
        label={t("settings.saveName")}
        busy={form.busy}
        message={form.message}
        onCancel={onCancel}
      />
    </Form>
  );
}

function EmailForm({ onSaved, onCancel }: EditFormProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const user = useUser();
  const form = useForm({
    initial: { newEmail: user.email, currentPassword: "" },
    schema: changeEmailInput,
    invalid: (field) => t(field === "newEmail" ? "form.email" : "form.passwordRequired"),
    failure: t("settings.saveFailed"),
    onSubmit: async (values) => {
      try {
        setSignedIn(queryClient, await api.auth.changeEmail(values));
      } catch (error) {
        if (isRefused(error, "WRONG_PASSWORD")) {
          return { field: "currentPassword", text: t("settings.wrongPassword") };
        }
        if (isRefused(error, "TOO_MANY_ATTEMPTS")) {
          return {
            field: "currentPassword",
            text: t("form.tooMany", { count: minutesToWait(error) }),
          };
        }
        if (isRefused(error, "EMAIL_TAKEN")) {
          return { field: "newEmail", text: t("settings.emailTaken") };
        }
        throw error;
      }
      onSaved();
      return undefined;
    },
  });

  return (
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
      <FormButtons
        label={t("settings.saveEmail")}
        busy={form.busy}
        message={form.message}
        onCancel={onCancel}
      />
    </Form>
  );
}

function PasswordForm({ onSaved, onCancel }: EditFormProps) {
  const { t } = useTranslation();
  const { api } = useApi();
  const form = useForm({
    initial: { currentPassword: "", newPassword: "" },
    schema: changePasswordInput,
    invalid: (field) => t(field === "newPassword" ? "form.password" : "form.passwordRequired"),
    failure: t("settings.saveFailed"),
    onSubmit: async (values) => {
      try {
        await api.auth.changePassword(values);
      } catch (error) {
        if (isRefused(error, "WRONG_PASSWORD")) {
          return { field: "currentPassword", text: t("settings.wrongPassword") };
        }
        if (isRefused(error, "TOO_MANY_ATTEMPTS")) {
          return {
            field: "currentPassword",
            text: t("form.tooMany", { count: minutesToWait(error) }),
          };
        }
        throw error;
      }
      onSaved();
      return undefined;
    },
  });

  return (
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
      <FormButtons
        label={t("settings.savePassword")}
        busy={form.busy}
        message={form.message}
        onCancel={onCancel}
      />
    </Form>
  );
}

interface EditRowProps {
  label: string;
  value: string;
  /** Told how to close the window, as saving and cancelling both do. */
  form: (close: () => void) => ReactNode;
  onOpen: () => void;
}

function EditRow({ label, value, form, onOpen }: EditRowProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  return (
    <>
      <SettingRow
        label={label}
        value={value}
        actions={
          <TextButton
            ref={button}
            aria-label={t("settings.changeField", { field: label })}
            onClick={() => {
              onOpen();
              setIsOpen(true);
            }}
          >
            {t("settings.change")}
          </TextButton>
        }
      />
      <Dialog title={label} open={isOpen} onOpenChange={setIsOpen} returnFocus={button}>
        {form(() => {
          setIsOpen(false);
        })}
      </Dialog>
    </>
  );
}

/**
 * Switches at once and saves behind it. A refusal puts back the language the account last
 * confirmed, and only the newest choice gets to do that, so quick changes can't undo each other.
 */
function LanguageRow({ onFailed }: { onFailed: (text: string | undefined) => void }) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const user = useUser();
  const latest = useRef(0);
  // What the server last agreed to, which an older choice saved after a newer one was
  // made can still change: a refusal of the newer one must go back to that.
  const confirmed = useRef(user.language);

  const choose = async (language: Language) => {
    const attempt = ++latest.current;
    onFailed(undefined);
    await setLanguage(language);
    try {
      const saved = await api.auth.updateLanguage({ language });
      confirmed.current = saved.language;
      if (attempt !== latest.current) return;
      setUser(queryClient, saved);
      await followAccount(saved.language);
    } catch {
      if (attempt !== latest.current) return;
      await setLanguage(confirmed.current ?? browserLanguage());
      // After the switch back, so it reads in the language the screen is in again.
      onFailed(t("settings.languageFailed"));
    }
  };

  return (
    <SettingRow
      label={t("settings.language")}
      value={
        <SettingSelect
          label={t("settings.language")}
          value={currentLanguage()}
          onChange={(event) => void choose(event.target.value as Language)}
        >
          {LANGUAGES.map((language) => (
            <option key={language} value={language} lang={language}>
              {LANGUAGE_NAMES[language]}
            </option>
          ))}
        </SettingSelect>
      }
    />
  );
}

export function Profile() {
  const { t } = useTranslation();
  const user = useUser();
  const [message, setMessage] = useState<string>();
  const clearMessage = () => {
    setMessage(undefined);
  };

  return (
    <SettingsPage title={t("settings.profile")}>
      <SettingRows>
        <EditRow
          // An old "Saved." would read as the answer to the change about to be made.
          onOpen={clearMessage}
          label={t("settings.name")}
          value={user.name}
          form={(close) => (
            <NameForm
              onCancel={close}
              onSaved={() => {
                close();
                setMessage(t("settings.saved"));
              }}
            />
          )}
        />
        <EditRow
          onOpen={clearMessage}
          label={t("settings.email")}
          value={user.email}
          form={(close) => (
            <EmailForm
              onCancel={close}
              onSaved={() => {
                close();
                setMessage(t("settings.saved"));
              }}
            />
          )}
        />
        <EditRow
          onOpen={clearMessage}
          label={t("settings.password")}
          value={PASSWORD_MASK}
          form={(close) => (
            <PasswordForm
              onCancel={close}
              onSaved={() => {
                close();
                setMessage(t("settings.passwordChanged"));
              }}
            />
          )}
        />
        <LanguageRow onFailed={setMessage} />
      </SettingRows>
      <FormMessage>{message}</FormMessage>
    </SettingsPage>
  );
}
