import { SettingsHead, TextLink } from "@mainquest/ui";
import { createLink } from "@tanstack/react-router";
import { NavArrowLeft } from "iconoir-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useTitle } from "../screens/useTitle.js";

const BackLink = createLink(TextLink);

interface SettingsPageProps {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}

export function SettingsPage({ title, action, children }: SettingsPageProps) {
  const { t } = useTranslation();
  useTitle(title);

  return (
    <>
      <SettingsHead
        title={title}
        action={action}
        back={
          <BackLink to="/settings">
            <NavArrowLeft aria-hidden="true" />
            {t("nav.settings")}
          </BackLink>
        }
      />
      {children}
    </>
  );
}
