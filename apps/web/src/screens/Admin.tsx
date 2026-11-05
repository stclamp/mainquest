import { useTranslation } from "react-i18next";
import { useUser } from "../auth/session.js";
import { NotFound } from "./NotFound.js";
import { Section } from "./Section.js";

export function Admin() {
  const { t } = useTranslation();
  const { role } = useUser();

  // A member has no reason to know this section exists.
  return role === "admin" ? <Section title={t("nav.server")} /> : <NotFound />;
}
