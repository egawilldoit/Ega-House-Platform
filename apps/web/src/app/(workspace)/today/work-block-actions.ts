"use server";

import { addTodayMeeting, assignTaskToBlock, changeWorkBlockStatus } from "@ega/application";
import { revalidatePath } from "next/cache";
import { getTodayScheduleContext } from "@/lib/services/today-schedule-service";
import { getWebTimeContext } from "@/lib/services/time-context-service";
import { stopTimerSession } from "@/lib/services/timer-service";
import { redirectWithWorkspaceFeedback } from "@/lib/workspace/workspace-navigation";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function getContext() {
  const [context, time] = await Promise.all([getTodayScheduleContext(), getWebTimeContext()]);
  return { ...context, time, input: { date: time.localDate, timezone: time.timezone } };
}

function refreshSchedules() {
  revalidatePath("/today");
  revalidatePath("/tasks");
}

export async function assignTaskSessionAction(taskId: string, blockId: string | null) {
  if (!uuid.test(taskId) || (blockId && !uuid.test(blockId))) return "Select a valid task and session.";
  const { actor, repository, input } = await getContext();
  const result = await assignTaskToBlock(actor, repository, { ...input, taskId, blockId });
  if (!result.ok) return result.errorMessage;
  refreshSchedules();
  return null;
}

export async function assignTaskSessionFormAction(form: FormData) {
  const taskId = String(form.get("taskId") ?? "");
  const blockId = String(form.get("blockId") ?? "") || null;
  const errorMessage = await assignTaskSessionAction(taskId, blockId);
  redirectWithWorkspaceFeedback("/today", { errorMessage: errorMessage ?? undefined });
}

export async function searchSessionTasksAction(search: string): Promise<{ tasks: Array<{ id: string; title: string }>; error: string | null }> {
  const { actor, repository } = await getTodayScheduleContext();
  const result = await repository.searchAssignableTasks(actor, search.trim().slice(0, 120));
  return result.ok
    ? { tasks: result.value, error: null }
    : { tasks: [], error: "Unable to find tasks right now." };
}

export async function changeWorkBlockAction(form: FormData) {
  const blockId = String(form.get("blockId") ?? "");
  const status = form.get("status");
  if (!uuid.test(blockId) || (status !== "active" && status !== "completed" && status !== "skipped")) {
    redirectWithWorkspaceFeedback("/today", { errorMessage: "Select a valid session action." });
    return;
  }

  const { actor, repository, supabase, input } = await getContext();
  if (status !== "active") {
    const active = await supabase.from("task_sessions").select("id").eq("owner_user_id", actor.userId)
      .eq("work_block_id", blockId).is("ended_at", null).maybeSingle();
    if (active.error) {
      redirectWithWorkspaceFeedback("/today", { errorMessage: "Unable to check the session timer." });
      return;
    }
    if (active.data) {
      if (form.get("confirmedSessionId") !== active.data.id) {
        redirectWithWorkspaceFeedback("/today", { errorMessage: "A timer is running. Confirm stopping it first." });
        return;
      }
      const stopped = await stopTimerSession({ sessionId: active.data.id, supabase, timezone: input.timezone });
      if (stopped.errorMessage) {
        redirectWithWorkspaceFeedback("/today", { errorMessage: stopped.errorMessage });
        return;
      }
    }
  }
  const result = await changeWorkBlockStatus(actor, repository, { ...input, blockId, status });
  if (result.ok) refreshSchedules();
  redirectWithWorkspaceFeedback("/today", { errorMessage: result.ok ? undefined : result.errorMessage });
}

export async function addTodayMeetingAction(form: FormData) {
  const { actor, repository, input } = await getContext();
  const result = await addTodayMeeting(actor, repository, {
    ...input,
    title: String(form.get("title") ?? "").slice(0, 200),
    startLocalTime: String(form.get("startLocalTime") ?? ""),
    endLocalTime: String(form.get("endLocalTime") ?? ""),
  });
  if (result.ok) refreshSchedules();
  redirectWithWorkspaceFeedback("/today", { errorMessage: result.ok ? undefined : result.errorMessage });
}
