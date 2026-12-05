"use server";

import { revalidatePath } from "next/cache";

import { createIdeaNote } from "@/lib/services/idea-note-service";

export type InboxCaptureResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export async function captureInboxIdea(input: {
  title: string;
  body?: string | null;
  projectId?: string | null;
  idempotencyKey?: string | null;
}): Promise<InboxCaptureResult> {
  const title = String(input.title ?? "").trim();
  if (!title) {
    return { ok: false, error: "Title is required." };
  }

  const result = await createIdeaNote(
    {
      title,
      body: input.body ?? null,
      projectId: input.projectId ?? undefined,
      idempotencyKey: input.idempotencyKey ?? undefined,
    },
    // createIdeaNote will handle its own supabase resolution
  );

  if (result.errorMessage) {
    return { ok: false, error: result.errorMessage };
  }

  if (!result.data) {
    return { ok: false, error: "Unable to capture idea right now." };
  }

  // The inbox surfaces that project this write. Legacy paths stay for
  // compatibility; /tasks + /today are where captured ideas actually render,
  // mirroring inbox-actions' revalidateTaskSurfaces.
  revalidatePath("/tasks");
  revalidatePath("/today");
  revalidatePath("/backlog");
  revalidatePath("/ideas");
  revalidatePath("/dashboard");

  return { ok: true, id: result.data.id };
}
