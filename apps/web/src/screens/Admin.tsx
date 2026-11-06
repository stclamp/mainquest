import { FormColumn } from "@mainquest/ui";
import { useTranslation } from "react-i18next";
import { ApiKeys } from "../admin/ApiKeys.js";
import { Invites } from "../admin/Invites.js";
import { Users } from "../admin/Users.js";
import { useUser } from "../auth/session.js";
import { NotFound } from "./NotFound.js";
import { Page } from "./Page.js";

export function Admin() {
  const { t } = useTranslation();
  const { role } = useUser();

  // A member has no reason to know this section exists.
  if (role !== "admin") return <NotFound />;

  return (
    <Page title={t("nav.server")}>
      <FormColumn wide>
        <Users />
        <Invites />
        <ApiKeys />
      </FormColumn>
    </Page>
  );
}
