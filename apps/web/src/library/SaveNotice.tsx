import { Notice } from "@mainquest/ui";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

const NOTICE_MS = 6000;

const ReportSaveFailed = createContext<() => void>(() => undefined);

/** Reports a refused change that no panel is open to show. */
export const useReportSaveFailed = () => useContext(ReportSaveFailed);

/**
 * Sits above the screens, because an answer can arrive after someone has moved to another
 * one, and a refusal must not pass in silence.
 */
export function SaveNotice({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [failedAt, setFailedAt] = useState<number>();
  const report = useCallback(() => {
    setFailedAt(Date.now());
  }, []);

  useEffect(() => {
    if (failedAt === undefined) return;
    const timer = setTimeout(() => {
      setFailedAt(undefined);
    }, NOTICE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [failedAt]);

  return (
    <ReportSaveFailed value={report}>
      {children}
      <Notice>{failedAt === undefined ? null : t("library.notSaved")}</Notice>
    </ReportSaveFailed>
  );
}
