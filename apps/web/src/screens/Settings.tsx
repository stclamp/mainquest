import { SettingsGroup, SettingsHead, SettingsLayout } from "@mainquest/ui";
import { Navigate, Outlet, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { normalizePath } from "../auth/redirect.js";
import { useUser } from "../auth/session.js";
import { SettingsRouterLink } from "../shell/links.js";
import { useTitle } from "./useTitle.js";

const INDEX_PATH = "/settings";
const phone = window.matchMedia("(max-width: 767px)");

function subscribeToPhone(onChange: () => void) {
  phone.addEventListener("change", onChange);
  return () => {
    phone.removeEventListener("change", onChange);
  };
}

function useIsPhone() {
  return useSyncExternalStore(subscribeToPhone, () => phone.matches);
}

export function Settings() {
  const { t } = useTranslation();
  const { role } = useUser();
  const { pathname } = useLocation();
  const path = normalizePath(pathname);
  const content = useRef<HTMLDivElement>(null);
  const lastPath = useRef(path);

  // Only the content changes, so a keyboard would otherwise stay in the list of sections.
  useEffect(() => {
    if (lastPath.current === path) return undefined;
    lastPath.current = path;
    // The address changes a moment before the new section is on screen.
    const frame = requestAnimationFrame(() => {
      content.current?.querySelector("h1")?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [path]);

  return (
    <SettingsLayout
      navLabel={t("nav.settings")}
      isIndex={path === INDEX_PATH}
      contentRef={content}
      nav={
        <>
          <SettingsGroup title={t("settings.groupAccount")}>
            <SettingsRouterLink to="/settings/profile">{t("settings.profile")}</SettingsRouterLink>
            <SettingsRouterLink to="/settings/devices">{t("settings.devices")}</SettingsRouterLink>
            <SettingsRouterLink to="/settings/data">{t("settings.data")}</SettingsRouterLink>
          </SettingsGroup>
          {role === "admin" ? (
            <SettingsGroup title={t("settings.groupServer")}>
              <SettingsRouterLink to="/settings/people">{t("settings.people")}</SettingsRouterLink>
              <SettingsRouterLink to="/settings/keys">{t("settings.keys")}</SettingsRouterLink>
              <SettingsRouterLink to="/settings/jobs">{t("settings.jobs")}</SettingsRouterLink>
              <SettingsRouterLink to="/settings/backups">
                {t("settings.backups")}
              </SettingsRouterLink>
            </SettingsGroup>
          ) : null}
        </>
      }
    >
      <Outlet />
    </SettingsLayout>
  );
}

/** The list of sections on a phone, where it is a screen of its own; a computer always shows one. */
export function SettingsIndex() {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  useTitle(t("nav.settings"));

  if (!isPhone) return <Navigate to="/settings/profile" replace />;
  return <SettingsHead title={t("nav.settings")} />;
}
