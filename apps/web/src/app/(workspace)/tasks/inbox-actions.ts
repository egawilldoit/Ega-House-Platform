"use server";

import { revalidatePath } from "next/cache";

import { convertInboxItemToTask, createAuthenticatedActor } from "@ega/application";
import { SupabaseInboxRepository, SupabaseTasksRepository } from "@ega/data-access";

import { archiveIdeaNote, createIdeaNote, restoreIdeaNote } from "@/lib/services/idea-note-service";
import { requireAuthenticatedUser } from "@/lib/services/auth-service";
import { moveTaskOnBoardForOwner, type MoveTaskOnBoardInput } from "@/lib/services/task-board-service";
import { createClient } from "@/lib/supabase/server";

export type TaskInboxItemFormState = {
  error: string | null;
  success: string | null;
};

function revalidateTaskSurfaces() {
  revalidatePath("/tasks");
  revalidatePath("/backlog");
  revalidatePath("/today");
}

export async function archiveTaskInboxItemAction(
  _previous: TaskInboxItemFormState,
  formData: FormData,
): Promise<TaskInboxItemFormState> {
  const id = String(formData.get("id") ?? "").trim();
  if (!id) {
    return { error: "Idea is required.", success: null };
  }

  const result = await archiveIdeaNote(id);
  if (result.errorMessage) {
    return { error: result.errorMessage, success: null };
  }

  revalidateTaskSurfaces();
  return { error: null, success: "Idea archived." };
}

export async function restoreTaskInboxItemAction(
  _previous: TaskInboxItemFormState,
  formData: FormData,
): Promise<TaskInboxItemFormState> {
  const id = String(formData.get("id") ?? "").trim();
  if (!id) {
    return { error: "Idea is required.", success: null };
  }

  const result = await restoreIdeaNote(id);
  if (result.errorMessage) {
    return { error: result.errorMessage, success: null };
  }

  revalidateTaskSurfaces();
  return { error: null, success: "Idea restored." };
}

export type MoveIdeaOnBoardResult =
  | { ok: true; /** The task exists, but could not reach the requested place. */ warning: string | null }
  | { ok: false; message: string };

/**
 * Turn a Backlog idea into a task at a board position. Conversion always
 * creates a To do task; the board move then applies the normal status rules.
 */
export async function moveIdeaOnBoardAction(
  input: Omit<MoveTaskOnBoardInput, "taskId" | "expectedUpdatedAt" | "blockedReason"> & {
    ideaId: string;
    projectId: string;
  },
): Promise<MoveIdeaOnBoardResult> {
  const { ideaId, projectId, ...position } = input;
  const inboxItemId = String(ideaId ?? "").trim();
  const normalizedProjectId = String(projectId ?? "").trim();
  if (!inboxItemId) return { ok: false, message: "Idea is required." };
  if (!normalizedProjectId) {
    return { ok: false, message: "Choose a project before turning this into a task." };
  }

  const supabase = await createClient();
  const user = await requireAuthenticatedUser({ supabase });
  const converted = await convertInboxItemToTask(
    createAuthenticatedActor(user.id),
    new SupabaseInboxRepository(supabase),
    new SupabaseTasksRepository(supabase),
    { inboxItemId, projectId: normalizedProjectId },
  );
  if (!converted.ok) return { ok: false, message: converted.errorMessage };

  let warning: string | null = null;
  if (position.toStatus !== "todo" || position.beforeTaskId || position.afterTaskId) {
    const moved = await moveTaskOnBoardForOwner(
      { ...position, taskId: converted.data.task.id },
      { supabase },
    );
    if (!moved.ok) warning = `Added to To do, but it could not be placed: ${moved.message}`;
  }

  revalidateTaskSurfaces();
  return { ok: true, warning };
}

export async function captureTaskInboxAction(title: string) {
  const result = await createIdeaNote({ title });
  if (result.errorMessage || !result.data) {
    return { capture: null, error: result.errorMessage ?? "Unable to capture task." };
  }
  revalidateTaskSurfaces();
  return { capture: { id: result.data.id, updatedAt: result.data.updated_at }, error: null };
}

export async function undoTaskInboxCaptureAction(id: string, updatedAt: string) {
  if (!updatedAt || !Number.isFinite(Date.parse(updatedAt))) return "failure";
  const result = await archiveIdeaNote(id, { expectedUpdatedAt: updatedAt });
  if (result.errorMessage || !result.data) return "failure";
  revalidateTaskSurfaces();
  return "success";
}
