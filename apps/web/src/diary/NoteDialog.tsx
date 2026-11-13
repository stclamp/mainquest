import { DAY_MINUTES, DIARY_TEXT_MAX_LENGTH } from "@mainquest/contracts";
import {
  Button,
  DangerLink,
  DateField,
  Dialog,
  DialogActions,
  DurationField,
  Field,
  FieldRow,
  GameChoice,
  GameChoices,
  MutedText,
  PanelMessage,
  PickedGame,
  SelectField,
  TextAreaField,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { countsOptions, entryKey, reloadListsNextTime } from "../library/queries.js";
import { useDebounced } from "../search/useDebounced.js";
import { TextRouterLink } from "../shell/links.js";
import { todayInBrowser } from "./format.js";
import { optionsOptions, reloadDiary } from "./queries.js";
import type { FeedItem } from "./queries.js";

/** A note as the feed has it, with the day it sits under. */
export type Note = Extract<FeedItem, { kind: "note" }> & { date: string };
interface PickedGameInfo {
  gameId: string;
  name: string;
  coverUrl: string | null;
}

const SEARCH_DELAY_MS = 250;
const CHOICES = 8;

interface NoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
  /** On a game's page the game is fixed and its field is not shown. */
  game?: PickedGameInfo | undefined;
  /** A note being changed; none for a new one. */
  note?: Note | undefined;
}

/** Mounted afresh for each opening, so what was typed last time does not linger. */
export function NoteDialog(props: NoteDialogProps) {
  const { t } = useTranslation();
  const title = props.note
    ? t("diary.editNote")
    : props.game
      ? t("diary.noteAbout", { name: props.game.name })
      : t("diary.newNote");
  return (
    <Dialog
      title={title}
      open={props.open}
      onOpenChange={props.onOpenChange}
      returnFocus={props.returnFocus}
      size="form"
    >
      {props.open ? <NoteForm {...props} /> : null}
    </Dialog>
  );
}

function GamePicker({ onPick }: { onPick: (game: PickedGameInfo) => void }) {
  const { t } = useTranslation();
  const { api } = useApi();
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim(), SEARCH_DELAY_MS);
  const counts = useQuery(countsOptions(api));
  const found = useQuery({
    queryKey: ["diary", "pick", query],
    queryFn: () =>
      api.library.list({ sort: "recent", limit: CHOICES, ...(query ? { q: query } : {}) }),
    retry: false,
  });

  if (counts.data?.all === 0) {
    return (
      <MutedText>
        {t("diary.noGames")} <TextRouterLink to="/search">{t("diary.searchGame")}</TextRouterLink>
      </MutedText>
    );
  }
  const items = found.data?.items ?? [];
  return (
    <>
      <Field
        label={t("diary.game")}
        type="search"
        placeholder={t("diary.findMine")}
        value={q}
        maxLength={100}
        onChange={({ target }) => {
          setQ(target.value);
        }}
        error={found.isError ? t("diary.searchFailed") : undefined}
      />
      {found.isSuccess && items.length === 0 ? <MutedText>{t("diary.nothing")}</MutedText> : null}
      {items.length > 0 ? (
        <GameChoices>
          {items.map((item) => (
            <GameChoice
              key={item.gameId}
              name={item.name}
              coverUrl={item.coverUrl}
              onPick={() => {
                onPick({ gameId: item.gameId, name: item.name, coverUrl: item.coverUrl });
              }}
            />
          ))}
        </GameChoices>
      ) : null}
    </>
  );
}

function NoteForm({ onOpenChange, game: fixed, note }: NoteDialogProps) {
  const { t } = useTranslation();
  const { api } = useApi();
  const queryClient = useQueryClient();
  const [game, setGame] = useState<PickedGameInfo | undefined>(
    fixed ?? (note ? note.game : undefined),
  );
  const [date, setDate] = useState(note?.date ?? todayInBrowser());
  const [hours, setHours] = useState(note?.minutes ? String(Math.floor(note.minutes / 60)) : "");
  const [minutes, setMinutes] = useState(note?.minutes ? String(note.minutes % 60) : "");
  const [platform, setPlatform] = useState<string | null | undefined>(
    note ? note.platform : undefined,
  );
  const [text, setText] = useState(note?.text ?? "");
  const [errors, setErrors] = useState<{ date?: string; time?: string; text?: string }>({});
  const [failed, setFailed] = useState(false);
  const [sureToDelete, setSureToDelete] = useState(false);
  const options = useQuery({
    ...optionsOptions(api, game?.gameId ?? ""),
    enabled: game !== undefined,
  });
  const chosenPlatform =
    platform === undefined ? (options.data?.defaultPlatform ?? null) : platform;

  const done = (gameId: string) => {
    reloadDiary(queryClient);
    void queryClient.invalidateQueries({ queryKey: entryKey(gameId) });
    reloadListsNextTime(queryClient);
    onOpenChange(false);
  };
  const refused = (error: Error) => {
    if (error instanceof ORPCError && error.code === "DATE_IN_FUTURE") {
      setErrors({ date: t("diary.future") });
    } else setFailed(true);
  };
  const save = useMutation({
    mutationFn: (fields: {
      date: string;
      minutes: number | null;
      platform: string | null;
      text: string;
    }) =>
      note
        ? api.diary.update({ id: note.id, ...fields })
        : api.diary.add({ gameId: game?.gameId ?? "", ...fields }),
    onSuccess: (saved) => {
      done(saved.gameId);
    },
    onError: refused,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.diary.remove({ id }),
    onSuccess: () => {
      done(note?.game.gameId ?? "");
    },
    onError: () => {
      setFailed(true);
    },
  });

  function submit() {
    setFailed(false);
    const h = hours === "" ? 0 : Number(hours);
    const m = minutes === "" ? 0 : Number(minutes);
    const total = h * 60 + m;
    const next: typeof errors = {};
    if (m > 59) next.time = t("diary.badMinutes");
    else if (total > DAY_MINUTES) next.time = t("diary.tooLong");
    if (date === "" || date > todayInBrowser()) next.date = t("diary.future");
    if (total === 0 && text.trim() === "") next.text = t("diary.needContent");
    setErrors(next);
    if (Object.keys(next).length > 0 || !game) return;
    save.mutate({
      date,
      minutes: total === 0 ? null : total,
      platform: chosenPlatform,
      text: text.trim(),
    });
  }

  const platforms = options.data?.platforms ?? [];
  const busy = save.isPending || remove.isPending;
  return (
    <>
      {/* A note stays with its game: moving it to another is a new note. */}
      {fixed || note ? null : game ? (
        <PickedGame
          label={t("diary.game")}
          name={game.name}
          coverUrl={game.coverUrl}
          changeLabel={t("diary.otherGame")}
          onChange={() => {
            setGame(undefined);
            setPlatform(undefined);
          }}
        />
      ) : (
        <GamePicker onPick={setGame} />
      )}
      {game ? (
        <>
          <FieldRow>
            <DateField
              label={t("diary.date")}
              value={date}
              max={todayInBrowser()}
              required
              onChange={({ target }) => {
                setDate(target.value);
              }}
              error={errors.date}
            />
            <SelectField
              label={t("diary.platform")}
              value={chosenPlatform ?? ""}
              onChange={({ target }) => {
                setPlatform(target.value === "" ? null : target.value);
              }}
            >
              {platforms.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
              {chosenPlatform !== null && !platforms.some((p) => p.slug === chosenPlatform) ? (
                <option value={chosenPlatform}>{note?.platformName ?? chosenPlatform}</option>
              ) : null}
              <option value="">{t("diary.noPlatform")}</option>
            </SelectField>
          </FieldRow>
          <DurationField
            label={t("diary.time")}
            hoursLabel={t("diary.hours")}
            minutesLabel={t("diary.minutes")}
            hoursUnit={t("diary.h")}
            minutesUnit={t("diary.min")}
            hours={hours}
            minutes={minutes}
            onHours={setHours}
            onMinutes={setMinutes}
            error={errors.time}
          />
          <TextAreaField
            label={t("diary.text")}
            placeholder={t("diary.textPlaceholder")}
            value={text}
            maxLength={DIARY_TEXT_MAX_LENGTH}
            rows={4}
            onChange={({ target }) => {
              setText(target.value);
            }}
            error={errors.text}
            hint={t("diary.hint")}
          />
        </>
      ) : null}
      <PanelMessage>{failed ? t("diary.notSaved") : null}</PanelMessage>
      <DialogActions>
        {game ? (
          <Button variant="main" busy={busy} onClick={submit}>
            {t("diary.save")}
          </Button>
        ) : null}
        <Button
          onClick={() => {
            onOpenChange(false);
          }}
        >
          {t("diary.cancel")}
        </Button>
        {note ? (
          <DangerLink
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) return;
              if (!sureToDelete) {
                setSureToDelete(true);
                return;
              }
              setFailed(false);
              remove.mutate(note.id);
            }}
          >
            {sureToDelete ? t("diary.deleteForGood") : t("diary.deleteNote")}
          </DangerLink>
        ) : null}
      </DialogActions>
    </>
  );
}
