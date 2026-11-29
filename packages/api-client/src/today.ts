import type { AssignTaskToBlockInput, CreateTodayMeetingInput, DailyWorkBlockDto, UpdateWorkBlockStatusInput } from "@ega/contracts";
import type {
  MobileTodayClearCompletedResponse,
  MobileTodayTaskMutationResponse,
  MobileTodayTaskStatusMutationResponse,
  MobileTodayResponse,
  TaskStatus,
} from "@ega/contracts/mobile";
import type { ApiResult } from "./errors";
import type { HttpClient } from "./http";

export type TodayApi = {
  assignBlockTask(blockId: string, input: AssignTaskToBlockInput, timezone?: string): Promise<ApiResult<{ ok: true }>>;
  unassignBlockTask(blockId: string, taskId: string, timezone?: string): Promise<ApiResult<{ ok: true }>>;
  updateBlockStatus(blockId: string, input: UpdateWorkBlockStatusInput, timezone?: string): Promise<ApiResult<{ ok: true }>>;
  createMeeting(input: CreateTodayMeetingInput, timezone?: string): Promise<ApiResult<{ ok: true; block: DailyWorkBlockDto }>>;
  get(date?: string, timezone?: string): Promise<ApiResult<MobileTodayResponse>>;
  plan(
    taskId: string,
    date?: string,
  ): Promise<ApiResult<MobileTodayTaskMutationResponse>>;
  remove(taskId: string): Promise<ApiResult<MobileTodayTaskMutationResponse>>;
  updateStatus(
    taskId: string,
    status: TaskStatus,
    blockedReason?: string | null,
  ): Promise<ApiResult<MobileTodayTaskStatusMutationResponse>>;
  clearCompleted(date?: string): Promise<ApiResult<MobileTodayClearCompletedResponse>>;
};

function encodedId(taskId: string) {
  return encodeURIComponent(taskId);
}

export function createTodayApi(http: HttpClient): TodayApi {
  return {
    assignBlockTask(blockId, input, timezone) {
      return http.request({ path: `/api/v1/today/blocks/${encodedId(blockId)}/tasks`, method: "POST", body: input, query: timezone ? { timezone } : undefined });
    },
    unassignBlockTask(blockId, taskId, timezone) {
      return http.request({ path: `/api/v1/today/blocks/${encodedId(blockId)}/tasks/${encodedId(taskId)}`, method: "DELETE", query: timezone ? { timezone } : undefined });
    },
    updateBlockStatus(blockId, input, timezone) {
      return http.request({ path: `/api/v1/today/blocks/${encodedId(blockId)}/status`, method: "POST", body: input, query: timezone ? { timezone } : undefined });
    },
    createMeeting(input, timezone) {
      return http.request({ path: "/api/v1/today/meetings", method: "POST", body: input, query: timezone ? { timezone } : undefined });
    },
    get(date, timezone) {
      return http.request<MobileTodayResponse>({
        path: "/api/today",
        query: date || timezone ? { date, timezone } : undefined,
      });
    },
    plan(taskId, date) {
      return http.request<MobileTodayTaskMutationResponse>({
        path: `/api/today/tasks/${encodedId(taskId)}`,
        method: "POST",
        ...(date ? { body: { date } } : {}),
      });
    },
    remove(taskId) {
      return http.request<MobileTodayTaskMutationResponse>({
        path: `/api/today/tasks/${encodedId(taskId)}`,
        method: "DELETE",
      });
    },
    updateStatus(taskId, status, blockedReason) {
      return http.request<MobileTodayTaskStatusMutationResponse>({
        path: `/api/today/tasks/${encodedId(taskId)}/status`,
        method: "PATCH",
        body: blockedReason ? { status, blockedReason } : { status },
      });
    },
    clearCompleted(date) {
      return http.request<MobileTodayClearCompletedResponse>({
        path: "/api/today/clear-completed",
        method: "POST",
        ...(date ? { body: { date } } : { body: {} }),
      });
    },
  };
}
