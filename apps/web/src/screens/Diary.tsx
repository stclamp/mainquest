import type { DiaryView } from "@mainquest/contracts";
import {
  ActionRow,
  DiaryAddButton,
  DiaryPage,
  DiaryTop,
  DiaryViewSwitch,
  MutedText,
  PageTitle,
} from "@mainquest/ui";
import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Calendar } from "../diary/Calendar.js";
import { useTips } from "../diary/DayView.js";
import { Feed } from "../diary/Feed.js";
import { todayInBrowser } from "../diary/format.js";
import { NoteDialog } from "../diary/NoteDialog.js";
import type { Note } from "../diary/NoteDialog.js";
import { useViewSettings } from "../library/useViewSettings.js";
import type { DiarySearch } from "../router.js";
import { TextRouterLink } from "../shell/links.js";
import { useTitle } from "./useTitle.js";

/** An address that names something unknown, or a month other than its day's, is put right. */
function rightAddress(
  searchStr: string,
  search: DiarySearch,
  current: string,
): DiarySearch | undefined {
  const raw = new URLSearchParams(searchStr);
  const unknown = (["view", "month", "day"] as const).some(
    (key) => raw.has(key) && search[key] === undefined,
  );
  const otherMonth =
    search.day !== undefined && search.month !== undefined && !search.day.startsWith(search.month);
  // The diary has nothing ahead of today.
  const ahead =
    (search.month !== undefined && search.month > current) ||
    (search.day !== undefined && search.day.slice(0, 7) > current);
  if (!unknown && !otherMonth && !ahead) return undefined;
  if (ahead) return { view: search.view, month: undefined, day: undefined };
  return {
    view: search.view,
    month: search.day === undefined ? search.month : search.day.slice(0, 7),
    day: search.day,
  };
}

export function Diary() {
  const { t } = useTranslation();
  useTitle(t("diary.title"));
  const search = useSearch({ from: "/diary" });
  const { searchStr } = useRouterState({
    select: ({ resolvedLocation, location }) => resolvedLocation ?? location,
  });
  const navigate = useNavigate({ from: "/diary" });
  const settings = useViewSettings();
  // What was pressed here wins over the stored choice, even if storing it failed.
  const [chosen, setChosen] = useState<DiaryView>();
  const view = search.view ?? chosen ?? settings.diaryView;
  const current = todayInBrowser().slice(0, 7);
  const asked = search.day?.slice(0, 7) ?? search.month ?? current;
  const month = asked > current ? current : asked;
  const tips = useTips();

  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [writing, setWriting] = useState<{ note?: Note } | null>(null);
  const editNote = (note: Note, button: HTMLElement) => {
    opener.current = button;
    setWriting({ note });
  };

  const fixed = rightAddress(searchStr, search, current);
  const [isWrong, fixView, fixMonth, fixDay] = [
    fixed !== undefined,
    fixed?.view,
    fixed?.month,
    fixed?.day,
  ];
  useEffect(() => {
    if (!isWrong) return;
    void navigate({
      search: { view: fixView, month: fixMonth, day: fixDay },
      replace: true,
      resetScroll: false,
    });
  }, [isWrong, fixView, fixMonth, fixDay, navigate]);

  const goTo = (next: { month: string; day: string | null }) => {
    void navigate({
      search: {
        view: "calendar",
        month: next.month === current && next.day === null ? undefined : next.month,
        day: next.day ?? undefined,
      },
      resetScroll: false,
    });
  };

  return (
    <DiaryPage>
      <DiaryTop>
        <PageTitle>{t("diary.title")}</PageTitle>
        <DiaryViewSwitch
          label={t("diary.viewLabel")}
          options={[
            { value: "feed" as const, label: t("diary.viewFeed") },
            { value: "calendar" as const, label: t("diary.viewCalendar") },
          ]}
          value={view}
          onChange={(next) => {
            setChosen(next);
            settings.change({ diaryView: next });
            void navigate({ search: next === "calendar" ? { view: next } : {} });
          }}
        />
        <DiaryAddButton
          ref={addButton}
          label={t("diary.add")}
          onClick={() => {
            opener.current = addButton.current;
            setWriting({});
          }}
        />
      </DiaryTop>
      {view === "calendar" ? (
        <Calendar
          month={month}
          open={search.day ?? null}
          onMonth={(next) => {
            goTo({ month: next, day: null });
          }}
          onOpen={(day) => {
            goTo({ month, day });
          }}
          tips={tips}
          onEditNote={editNote}
        />
      ) : (
        <Feed
          onEditNote={editNote}
          empty={
            <>
              <MutedText>{t("diary.empty")}</MutedText>
              <ActionRow>
                <TextRouterLink to="/search" state={{ focusSearch: true }}>
                  {t("diary.findGame")}
                </TextRouterLink>
                <TextRouterLink to="/connections">{t("diary.connect")}</TextRouterLink>
              </ActionRow>
            </>
          }
        />
      )}
      <NoteDialog
        open={writing !== null}
        onOpenChange={(open) => {
          if (!open) setWriting(null);
        }}
        returnFocus={opener}
        note={writing?.note}
      />
    </DiaryPage>
  );
}
