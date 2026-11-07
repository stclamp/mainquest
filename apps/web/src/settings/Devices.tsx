import { FormMessage, SettingRow, SettingRows, TextButton } from "@mainquest/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { SettingsPage } from "./SettingsPage.js";

export function Devices() {
  const { t } = useTranslation();
  const { api } = useApi();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  async function signOutOthers() {
    if (busy) return;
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
    <SettingsPage title={t("settings.devices")}>
      <SettingRows>
        <SettingRow
          label={t("settings.otherDevices")}
          actions={
            <TextButton aria-disabled={busy || undefined} onClick={() => void signOutOthers()}>
              {t("settings.signOutOthers")}
            </TextButton>
          }
        />
      </SettingRows>
      <FormMessage>{message}</FormMessage>
    </SettingsPage>
  );
}
