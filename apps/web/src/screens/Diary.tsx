import {
  ActionRow,
  DiaryAddButton,
  DiaryColumn,
  DiaryHead,
  DiaryLead,
  MutedText,
  PageTitle,
} from "@mainquest/ui";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Feed } from "../diary/Feed.js";
import { NoteDialog } from "../diary/NoteDialog.js";
import type { Note } from "../diary/NoteDialog.js";
import { TextRouterLink } from "../shell/links.js";
import { useTitle } from "./useTitle.js";

export function Diary() {
  const { t } = useTranslation();
  useTitle(t("diary.title"));
  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [writing, setWriting] = useState<{ note?: Note } | null>(null);

  return (
    <DiaryColumn>
      <DiaryHead
        title={<PageTitle>{t("diary.title")}</PageTitle>}
        action={
          <DiaryAddButton
            ref={addButton}
            label={t("diary.add")}
            onClick={() => {
              opener.current = addButton.current;
              setWriting({});
            }}
          />
        }
      />
      <DiaryLead>{t("diary.lead")}</DiaryLead>
      <Feed
        onEditNote={(note, button) => {
          opener.current = button;
          setWriting({ note });
        }}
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
      <NoteDialog
        open={writing !== null}
        onOpenChange={(open) => {
          if (!open) setWriting(null);
        }}
        returnFocus={opener}
        note={writing?.note}
      />
    </DiaryColumn>
  );
}
