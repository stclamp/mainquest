import { PLAYTHROUGH_NOTE_MAX_LENGTH } from "@mainquest/contracts";
import type { PlaythroughResult } from "@mainquest/contracts";
import {
  Button,
  ChoiceField,
  DangerLink,
  DateField,
  Dialog,
  DialogActions,
  FieldRow,
  PanelMessage,
  SelectField,
  TextAreaField,
} from "@mainquest/ui";
import { ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../auth/session.js";
import { capitalize, ordinal, todayInBrowser } from "./format.js";
import { optionsOptions, reloadDiary } from "./queries.js";
import type { Playthrough } from "./queries.js";

const RESULTS: PlaythroughResult[] = ["playing", "completed", "dropped"];

interface PlaythroughDialogProps {
  gameId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
  /** The one being changed; none for a new one. */
  playthrough?: Playthrough | undefined;
}

export function PlaythroughDialog(props: PlaythroughDialogProps) {
  const { t } = useTranslation();
  const title = props.playthrough
    ? t("playthrough.editTitle", { nth: capitalize(ordinal(t, props.playthrough.number)) })
    : t("playthrough.newTitle");
  return (
    <Dialog
      title={title}
      open={props.open}
      onOpenChange={props.onOpenChange}
      returnFocus={props.returnFocus}
      size="form"
    >
      {props.open ? <PlaythroughForm {...props} /> : null}
    </Dialog>
  );
}

function PlaythroughForm({ gameId, onOpenChange, playthrough }: PlaythroughDialogProps) {
  const { t } = useTranslation();
  const { api } = useApi();
  const queryClient = useQueryClient();
  const options = useQuery(optionsOptions(api, gameId));
  const [platform, setPlatform] = useState<string | null | undefined>(
    playthrough ? playthrough.platform : undefined,
  );
  const [startedOn, setStartedOn] = useState(
    playthrough ? (playthrough.startedOn ?? "") : todayInBrowser(),
  );
  const [finishedOn, setFinishedOn] = useState(playthrough?.finishedOn ?? "");
  const [result, setResult] = useState<PlaythroughResult>(playthrough?.result ?? "playing");
  const [note, setNote] = useState(playthrough?.note ?? "");
  const [errors, setErrors] = useState<{ start?: string; end?: string }>({});
  const [failed, setFailed] = useState(false);
  const [sureToDelete, setSureToDelete] = useState(false);
  const chosenPlatform =
    platform === undefined ? (options.data?.defaultPlatform ?? null) : platform;

  const done = () => {
    reloadDiary(queryClient);
    onOpenChange(false);
  };
  const save = useMutation({
    mutationFn: (fields: {
      platform: string | null;
      startedOn: string | null;
      finishedOn: string | null;
      result: PlaythroughResult;
      note: string;
    }) =>
      playthrough
        ? api.playthrough.update({ id: playthrough.id, ...fields })
        : api.playthrough.add({ gameId, ...fields }),
    onSuccess: done,
    onError: (error) => {
      if (error instanceof ORPCError && error.code === "DATE_IN_FUTURE") {
        setErrors({ start: t("diary.future") });
      } else setFailed(true);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.playthrough.remove({ id }),
    onSuccess: done,
    onError: () => {
      setFailed(true);
    },
  });

  function submit() {
    setFailed(false);
    const today = todayInBrowser();
    // A finished playthrough with no end chosen ends today.
    const end = result === "playing" ? null : finishedOn || today;
    const start = startedOn || null;
    const next: typeof errors = {};
    if (start !== null && start > today) next.start = t("diary.future");
    if (end !== null && end > today) next.end = t("diary.future");
    else if (start !== null && end !== null && end < start)
      next.end = t("playthrough.endBeforeStart");
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    save.mutate({
      platform: chosenPlatform,
      startedOn: start,
      finishedOn: end,
      result,
      note: note.trim(),
    });
  }

  const platforms = options.data?.platforms ?? [];
  const busy = save.isPending || remove.isPending;
  return (
    <>
      <SelectField
        label={t("playthrough.platform")}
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
          <option value={chosenPlatform}>{playthrough?.platformName ?? chosenPlatform}</option>
        ) : null}
        <option value="">{t("diary.noPlatform")}</option>
      </SelectField>
      <FieldRow>
        <DateField
          label={t("playthrough.start")}
          value={startedOn}
          max={todayInBrowser()}
          onChange={({ target }) => {
            setStartedOn(target.value);
          }}
          error={errors.start}
        />
        <DateField
          label={t("playthrough.end")}
          value={result === "playing" ? "" : finishedOn}
          max={todayInBrowser()}
          disabled={result === "playing"}
          onChange={({ target }) => {
            setFinishedOn(target.value);
          }}
          error={errors.end}
        />
      </FieldRow>
      <ChoiceField
        label={t("playthrough.result")}
        value={result}
        options={RESULTS.map((value) => ({ value, label: t(`playthrough.result_${value}`) }))}
        onChange={(value) => {
          const next = value as PlaythroughResult;
          setResult(next);
          if (next === "playing") setFinishedOn("");
        }}
      />
      <TextAreaField
        label={t("playthrough.note")}
        placeholder={t("playthrough.notePlaceholder")}
        value={note}
        rows={3}
        maxLength={PLAYTHROUGH_NOTE_MAX_LENGTH}
        onChange={({ target }) => {
          setNote(target.value);
        }}
      />
      <PanelMessage>{failed ? t("diary.notSaved") : null}</PanelMessage>
      <DialogActions>
        <Button variant="main" busy={busy} onClick={submit}>
          {t("diary.save")}
        </Button>
        <Button
          onClick={() => {
            onOpenChange(false);
          }}
        >
          {t("diary.cancel")}
        </Button>
        {playthrough ? (
          <DangerLink
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) return;
              if (!sureToDelete) {
                setSureToDelete(true);
                return;
              }
              setFailed(false);
              remove.mutate(playthrough.id);
            }}
          >
            {sureToDelete ? t("diary.deleteForGood") : t("playthrough.delete")}
          </DangerLink>
        ) : null}
      </DialogActions>
    </>
  );
}
