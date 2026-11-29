"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";

type DeleteSessionAction = (formData: FormData) => void | Promise<void>;

type DeleteSessionButtonProps = {
  sessionId: string;
  taskTitle: string;
  returnTo: string;
  action: DeleteSessionAction;
};

/**
 * Explicit, owner-triggered deletion with an inline confirmation step.
 *
 * The first press reveals the destructive submit plus Cancel; nothing is sent
 * until the owner confirms the exact session row.
 */
export function DeleteSessionButton({
  sessionId,
  taskTitle,
  returnTo,
  action,
}: DeleteSessionButtonProps) {
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <form
        action={action}
        className="flex shrink-0 items-center gap-1"
        data-testid={`delete-session-confirm-${sessionId}`}
      >
        <input type="hidden" name="sessionId" value={sessionId} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <Button
          type="submit"
          variant="danger"
          size="sm"
          aria-label={`Confirm delete session for ${taskTitle}`}
          title="Confirm delete"
          className="h-7 px-2 max-[761px]:h-10"
        >
          Delete
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(false)}
          aria-label={`Cancel deleting session for ${taskTitle}`}
          title="Cancel"
          className="h-7 px-2 max-[761px]:h-10"
        >
          Cancel
        </Button>
      </form>
    );
  }

  return (
    <Button
      type="button"
      variant="muted"
      size="sm"
      onClick={() => setConfirming(true)}
      aria-label={`Delete session for ${taskTitle}`}
      title="Delete session"
      className="h-7 w-7 !px-0 max-[761px]:h-10 max-[761px]:w-10"
      data-testid={`delete-session-${sessionId}`}
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}
