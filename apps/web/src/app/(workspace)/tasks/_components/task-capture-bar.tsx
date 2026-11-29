"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUndoToast } from "@/components/ui/use-undo-toast";
import { captureTaskInboxAction, undoTaskInboxCaptureAction } from "../inbox-actions";

export function TaskCaptureBar() {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { showUndo } = useUndoToast();

  function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !title.trim()) return;
    setError(null);
    const submitted = title;
    startTransition(async () => {
      const result = await captureTaskInboxAction(submitted);
      if (!result.capture) {
        setError(result.error);
        return;
      }
      const { id, updatedAt } = result.capture;
      setTitle((current) => current === submitted ? "" : current);
      showUndo({
        message: "Task captured in Inbox.",
        undo: () => undoTaskInboxCaptureAction(id, updatedAt),
      });
    });
  }

  return (
    <form id="qa" onSubmit={capture} className="grid gap-2 border-b border-[var(--ega-divider)] p-4">
      <label htmlFor="task-capture-title" className="text-sm">
        Capture a task and press Enter. It lands in Inbox.
      </label>
      <div className="flex gap-2">
        <Input id="task-capture-title" value={title} onChange={(event) => setTitle(event.target.value)} />
        <Button type="submit" variant="secondary" disabled={pending || !title.trim()}>
          Capture
        </Button>
      </div>
      {error ? <p role="alert" className="feedback-block">{error}</p> : null}
    </form>
  );
}
