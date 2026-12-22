import type { StartTimerInput, SwitchTimerInput } from "@ega/contracts";
import type {
  LogTimerSessionInput,
  LogTimerSessionResponse,
  StopTimerInput,
  TimerSessionListResponse,
  TimerStartResponse,
  TimerStopResponse,
  TimerWorkspaceState,
} from "@ega/contracts/mobile";
import type { ApiResult } from "./errors";
import type { HttpClient } from "./http";

export type TimerApi = {
  workspace(): Promise<ApiResult<TimerWorkspaceState>>;
  start(taskId: string, workBlockId?: string, startedAt?: string): Promise<ApiResult<TimerStartResponse>>;
  switch(input: SwitchTimerInput): Promise<ApiResult<TimerStartResponse>>;
  stop(sessionId: string, endedAt?: string): Promise<ApiResult<TimerStopResponse>>;
  /** Sessions overlapping [from, to), ISO instants. */
  sessions(from: string, to: string): Promise<ApiResult<TimerSessionListResponse>>;
  logSession(input: LogTimerSessionInput): Promise<ApiResult<LogTimerSessionResponse>>;
};

export function createTimerApi(http: HttpClient): TimerApi {
  return {
    workspace() {
      return http.request<TimerWorkspaceState>({ path: "/api/timer/workspace" });
    },
    start(taskId, workBlockId, startedAt) {
      const body: StartTimerInput = {
        taskId,
        ...(workBlockId ? { workBlockId } : {}),
        ...(startedAt ? { startedAt } : {}),
      };
      return http.request<TimerStartResponse>({
        path: "/api/timer/start",
        method: "POST",
        body,
      });
    },
    switch(input) {
      return http.request({ path: "/api/v1/timer/switch", method: "POST", body: input });
    },
    stop(sessionId, endedAt) {
      const body: StopTimerInput = { sessionId, ...(endedAt ? { endedAt } : {}) };
      return http.request<TimerStopResponse>({
        path: "/api/timer/stop",
        method: "POST",
        body,
      });
    },
    sessions(from, to) {
      const query = new URLSearchParams({ from, to }).toString();
      return http.request<TimerSessionListResponse>({ path: `/api/timer/sessions?${query}` });
    },
    logSession(input) {
      return http.request<LogTimerSessionResponse>({
        path: "/api/timer/sessions",
        method: "POST",
        body: input,
      });
    },
  };
}
