import { FormMessage, SettingRows } from "@mainquest/ui";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUser } from "../auth/session.js";
import { NotFound } from "../screens/NotFound.js";
import { SettingsPage } from "../settings/SettingsPage.js";
import { CreateInvite, InviteRows } from "./Invites.js";
import { UserRows } from "./Users.js";

function PeopleList() {
  const { t } = useTranslation();
  const [message, setMessage] = useState<string>();
  const createButton = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  return (
    <SettingsPage
      title={t("settings.people")}
      action={<CreateInvite buttonRef={createButton} onMessage={setMessage} />}
    >
      {/* Next to the button the message is about, not below a long list. */}
      <FormMessage>{message}</FormMessage>
      <SettingRows ref={list} tabIndex={-1}>
        <UserRows
          onRemoved={() => {
            list.current?.focus();
          }}
        />
        <InviteRows createButton={createButton} onMessage={setMessage} />
      </SettingRows>
    </SettingsPage>
  );
}

export function People() {
  const { role } = useUser();

  // A member has no reason to know this section exists.
  return role === "admin" ? <PeopleList /> : <NotFound />;
}
