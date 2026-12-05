"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUndoToast } from "@/components/ui/use-undo-toast";
import { captureTaskInboxAction, undoTaskInboxCaptureAction } from "../inbox-actions";

export function TaskCaptureBar() {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [washKey, setWashKey] = useState(0);
  const [pending, startTransition] = useTransition();
  const { showUndo } = useUndoToast();
  const hasTitle = title.trim().length > 0;

  function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !hasTitle) return;
    setError(null);
    const submitted = title;
    startTransition(async () => {
      const result = await captureTaskInboxAction(submitted);
      if (!result.capture) {
        setError(result.error);
        return;
      }
      const { id, updatedAt } = result.capture;
      setTitle((current) => (current === submitted ? "" : current));
      setWashKey((key) => key + 1);
      showUndo({
        message: "Task captured in Inbox.",
        undo: () => undoTaskInboxCaptureAction(id, updatedAt),
      });
    });
  }

  return (
    <form
      id="qa"
      onSubmit={capture}
      className="relative flex flex-col gap-1.5 border-b border-[var(--ega-divider)] px-[18px] py-2.5"
    >
      {washKey > 0 ? (
        <span
          key={washKey}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 motion-add-wash"
        />
      ) : null}
      <label htmlFor="task-capture-title" className="sr-only">
        Capture a task and press Enter. It lands in Inbox.
      </label>
      <div className="relative flex items-center gap-2">
        <Input
          id="task-capture-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Capture a task and press Enter — lands in Inbox"
          autoComplete="off"
          className="relative h-9 min-w-0 flex-1 rounded-full border-[var(--ega-border)] bg-transparent px-4 text-sm"
        />
        <Button
          type="submit"
          variant={hasTitle ? "primary" : "secondary"}
          disabled={pending || !hasTitle}
          className="relative h-9 shrink-0 px-4"
        >
          Capture
        </Button>
      </div>
      {error ? (
        <p
          role="alert"
          className="text-[length:var(--text-meta)] text-[color:var(--status-overdue)]"
        >
          {error}
        </p>
      ) : null}
    </form>
  );
}
