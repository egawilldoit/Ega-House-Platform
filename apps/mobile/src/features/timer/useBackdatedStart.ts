import { useMutation } from "@tanstack/react-query";
import type { TimerStartResponse } from "@ega/contracts/mobile";

import { syncTracking } from "../../background/trackingSync";
import { getApiClient, unwrapApiResult } from "../../lib/api";
import { queryClient } from "../../lib/query-client";
import { timerNotificationService } from "../notifications/timerNotificationService";
import { findCachedProjectName } from "../tasks/projectLookup";

export type BackdatedStartInput = {
  taskId: string;
  /** ISO instant for "I started earlier"; omitted starts now. */
  startedAt?: string;
};

function isConflictError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (!("code" in error)) return false;
  return error.code === "CONFLICT";
}

/** User-facing start error; a 409 overlap suggests a shorter backdate. */
export function backdatedStartErrorMessage(error: unknown): string | null {
  if (!error) return null;
  const message =
    error instanceof Error && error.message ? error.message : "Could not start the timer.";
  if (isConflictError(error)) return `${message} Try a shorter time ago.`;
  return message;
}

export function useBackdatedStart() {
  return useMutation({
    mutationFn: async (input: BackdatedStartInput): Promise<TimerStartResponse> =>
      unwrapApiResult(
        await getApiClient().timer.start(input.taskId, undefined, input.startedAt),
      ),
    retry: 0,
    onSuccess: async (result) => {
      const active = result.activeSession;
      void timerNotificationService.show({
        sessionId: active.sessionId,
        title: active.taskTitle,
        startedAtMs: Date.parse(active.startedAt),
        projectName: findCachedProjectName(queryClient, active.taskId),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["timer"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        syncTracking(),
      ]);
    },
  });
}
