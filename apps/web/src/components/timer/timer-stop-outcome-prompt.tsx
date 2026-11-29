"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { useFormStatus } from "react-dom";

import { submitStoppedTimerOutcomeAction } from "@/app/(workspace)/timer/actions";
import { Button } from "@/components/ui/button";

type TimerStopOutcomePromptProps = {
  taskId: string;
  taskTitle: string;
  /** Exact stopped row; when absent the note field is not offered. */
  sessionId?: string | null;
  returnTo: string;
};

// Mirrors TIMER_HANDOFF_NOTE_MAX_LENGTH in the server timer service. The
// service cannot be imported here because it owns the server Supabase client.
const HANDOFF_NOTE_MAX_LENGTH = 500;

const OUTCOME_OPTIONS = [
  {
    value: "done",
    label: "Done",
    detail: "Stop and mark the task done.",
  },
  {
    value: "in_progress",
    label: "Still in progress",
    detail: "Stop and keep the task active.",
  },
  {
    value: "blocked",
    label: "Blocked",
    detail: "Stop and capture what is blocking it.",
  },
  {
    value: "no_change",
    label: "No status change",
    detail: "Only stop the timer.",
  },
] as const;

function SubmitOutcomeButton() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving..." : "Save outcome"}
    </Button>
  );
}

export function TimerStopOutcomePrompt({
  taskId,
  taskTitle,
  sessionId,
  returnTo,
}: TimerStopOutcomePromptProps) {
  const [selectedOutcome, setSelectedOutcome] =
    useState<(typeof OUTCOME_OPTIONS)[number]["value"]>("done");
  const [handoffNote, setHandoffNote] = useState("");
  const [noteDismissed, setNoteDismissed] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const noteInputRef = useRef<HTMLInputElement>(null);
  const blockedReasonId = `timer-blocked-reason-${taskId}`;
  const handoffNoteId = `timer-handoff-note-${taskId}`;
  const showHandoffNote = Boolean(sessionId) && !noteDismissed;

  function handleHandoffNoteKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      formRef.current?.requestSubmit();
      return;
    }

    if (event.key === "Escape") {
      // Skip the optional note and continue with the selected outcome. Clear
      // the DOM value first so a pending React state update cannot submit it.
      event.preventDefault();
      event.stopPropagation();
      if (noteInputRef.current) noteInputRef.current.value = "";
      setHandoffNote("");
      setNoteDismissed(true);
      formRef.current?.requestSubmit();
    }
  }

  return (
    <section className="rounded-[1rem] border border-[var(--border)] bg-[color:var(--instrument)] p-4">
      <p className="glass-label text-etch">Timer stopped</p>
      <p className="mt-2 text-sm text-[color:var(--foreground)]">
        What happened with <span className="font-medium">{taskTitle}</span>?
      </p>

      <form
        ref={formRef}
        action={submitStoppedTimerOutcomeAction}
        className="mt-4 space-y-4"
      >
        <input type="hidden" name="taskId" value={taskId} />
        {sessionId ? <input type="hidden" name="sessionId" value={sessionId} /> : null}
        <input type="hidden" name="returnTo" value={returnTo} />

        {showHandoffNote ? (
          <div className="space-y-2">
            <label htmlFor={handoffNoteId} className="form-label">
              Next step <span className="font-normal">(optional)</span>
            </label>
            <input
              ref={noteInputRef}
              id={handoffNoteId}
              name="handoffNote"
              type="text"
              maxLength={HANDOFF_NOTE_MAX_LENGTH}
              value={handoffNote}
              onChange={(event) => setHandoffNote(event.target.value)}
              onKeyDown={handleHandoffNoteKeyDown}
              className="input-instrument w-full px-3 py-2 text-sm normal-case tracking-normal"
              placeholder="Where I left off…"
              autoComplete="off"
            />
            <p className="text-xs text-[color:var(--muted-foreground)]">
              Enter saves and continues. Esc skips the note.
            </p>
          </div>
        ) : null}

        <fieldset className="grid gap-2">
          <legend className="sr-only">Timer outcome</legend>
          {OUTCOME_OPTIONS.map((option) => {
            const outcomeInputId = `${taskId}-timer-outcome-${option.value}`;
            return (
              <label
                htmlFor={outcomeInputId}
                key={option.value}
                className="flex cursor-pointer items-start gap-3 rounded-[0.8rem] border border-[var(--border)] bg-[var(--ega-surface)] px-3 py-3 text-sm transition hover:border-[var(--signal-live)]"
              >
                <span className="sr-only">{option.label}</span>
                <input
                  id={outcomeInputId}
                  type="radio"
                  name="outcome"
                  value={option.value}
                  checked={selectedOutcome === option.value}
                  onChange={() => setSelectedOutcome(option.value)}
                  className="mt-1"
                />
                <span className="min-w-0">
                  <span className="block font-medium text-[color:var(--foreground)]">
                    {option.label}
                  </span>
                  <span className="mt-1 block text-xs leading-5 text-[color:var(--muted-foreground)]">
                    {option.detail}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>

        {selectedOutcome === "blocked" ? (
          <div className="space-y-2">
            <label htmlFor={blockedReasonId} className="form-label">
              Blocked reason
            </label>
            <textarea
              id={blockedReasonId}
              name="blockedReason"
              required
              rows={3}
              minLength={2}
              className="input-instrument min-h-20 w-full resize-y px-3 py-2 text-sm normal-case tracking-normal"
              placeholder="What is blocking the next step?"
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <SubmitOutcomeButton />
        </div>
      </form>
    </section>
  );
}
