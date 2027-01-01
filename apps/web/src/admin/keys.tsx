import { igdbKeysInput, psnTokenInput, steamKeyInput } from "@mainquest/contracts";
import type { KeyProvider } from "@mainquest/contracts";
import { Field, Form, FormMessage, Hint, PasswordField, TextLink } from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { queryOptions } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../api.js";
import { useApi } from "../auth/session.js";
import { useForm, type Refusal } from "../auth/useForm.js";

const GUIDE_URL = "https://github.com/stclamp/mainquest/blob/main/docs/self-hosting.md#api-keys";

/** Where to get the key. The PlayStation token has its steps under the field instead. */
export function KeyGuideLink({ provider }: { provider: Exclude<KeyProvider, "psn"> }) {
  const { t } = useTranslation();

  return (
    <TextLink href={GUIDE_URL} target="_blank" rel="noreferrer">
      {t(`setup.${provider}Guide`)}
    </TextLink>
  );
}

export function keysQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ["admin", "keys"],
    queryFn: () => api.admin.listKeys(),
    retry: false,
  });
}

export function noticesQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ["admin", "notices"],
    queryFn: () => api.admin.notices(),
    retry: false,
  });
}

interface KeyFormProps {
  /** Reports a saved key, and whether the service got to check it. */
  onSaved: (verified: boolean) => void;
  /** The buttons, told whether a save is under way. */
  actions: (saving: boolean) => ReactNode;
  autoFocus?: boolean;
}

function useSaveKey<V extends Record<string, string>>(
  provider: KeyProvider,
  field: keyof V & string,
  onSaved: (verified: boolean) => void,
) {
  const { t } = useTranslation();

  return async (send: () => Promise<{ verified: boolean }>): Promise<Refusal<V> | undefined> => {
    try {
      const { verified } = await send();
      onSaved(verified);
      return verified ? undefined : { field, text: t(`keys.${provider}.unverified`) };
    } catch (error) {
      if (error instanceof ORPCError && error.code === "INVALID_KEY") {
        return { field, text: t(`keys.${provider}.invalid`) };
      }
      throw error;
    }
  };
}

export function IgdbKeyForm({ onSaved, actions, autoFocus = false }: KeyFormProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const save = useSaveKey<{ clientId: string; clientSecret: string }>(
    "igdb",
    "clientSecret",
    onSaved,
  );
  const form = useForm({
    initial: { clientId: "", clientSecret: "" },
    schema: igdbKeysInput,
    invalid: () => t("keys.required"),
    failure: t("form.saveFailed"),
    onSubmit: async (values) => {
      const refusal = await save(() => api.admin.setIgdbKeys(values));
      await queryClient.invalidateQueries({ queryKey: keysQuery(api).queryKey });
      return refusal;
    },
  });

  return (
    <Form onSubmit={form.onSubmit}>
      <Field
        {...form.field("clientId")}
        label={t("keys.clientId")}
        autoComplete="off"
        maxLength={200}
        autoFocus={autoFocus}
      />
      <PasswordField
        {...form.field("clientSecret")}
        label={t("keys.clientSecret")}
        showLabel={t("keys.show")}
        autoComplete="off"
        maxLength={200}
      />
      {actions(form.busy)}
      <FormMessage>{form.message}</FormMessage>
    </Form>
  );
}

export function SteamKeyForm({ onSaved, actions, autoFocus = false }: KeyFormProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const save = useSaveKey<{ apiKey: string }>("steam", "apiKey", onSaved);
  const form = useForm({
    initial: { apiKey: "" },
    schema: steamKeyInput,
    invalid: () => t("keys.required"),
    failure: t("form.saveFailed"),
    onSubmit: async (values) => {
      const refusal = await save(() => api.admin.setSteamKey(values));
      await queryClient.invalidateQueries({ queryKey: keysQuery(api).queryKey });
      return refusal;
    },
  });

  return (
    <Form onSubmit={form.onSubmit}>
      <PasswordField
        {...form.field("apiKey")}
        label={t("keys.apiKey")}
        showLabel={t("keys.show")}
        autoComplete="off"
        maxLength={200}
        autoFocus={autoFocus}
      />
      {actions(form.busy)}
      <FormMessage>{form.message}</FormMessage>
    </Form>
  );
}

export function PsnTokenForm({ onSaved, actions, autoFocus = false }: KeyFormProps) {
  const { t } = useTranslation();
  const { api, queryClient } = useApi();
  const save = useSaveKey<{ npsso: string }>("psn", "npsso", onSaved);
  const form = useForm({
    initial: { npsso: "" },
    schema: psnTokenInput,
    invalid: () => t("keys.required"),
    failure: t("form.saveFailed"),
    onSubmit: async (values) => {
      const refusal = await save(() => api.admin.setPsnToken(values));
      // A new token puts every PlayStation card back in order and ends the warning.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keysQuery(api).queryKey }),
        queryClient.invalidateQueries({ queryKey: noticesQuery(api).queryKey }),
        queryClient.invalidateQueries({ queryKey: ["connections"] }),
      ]);
      return refusal;
    },
  });

  return (
    <Form onSubmit={form.onSubmit}>
      <PasswordField
        {...form.field("npsso")}
        label={t("keys.npsso")}
        showLabel={t("keys.show")}
        autoComplete="off"
        maxLength={200}
        autoFocus={autoFocus}
      />
      <Hint>{t("keys.npssoHint")}</Hint>
      {actions(form.busy)}
      <FormMessage>{form.message}</FormMessage>
    </Form>
  );
}
