import type { DailyWorkBlock } from "@ega/domain";

export type DailyWorkBlockDto = Readonly<DailyWorkBlock>;

export type DailyWorkBlockBudgetDto = Readonly<{
  trackedSeconds: number;
  taskSeconds: Record<string, number>;
  remainingSeconds: number;
  overtimeSeconds: number;
  earlyReleasedMinutes: number;
}>;

export type DailyScheduleDto = Readonly<{
  blocks: DailyWorkBlockDto[];
  assignments: Array<{ blockId: string; task: { id: string; title: string; status: string } }>;
  projected: boolean;
}>;

export type DailyScheduleBudgetsDto = Readonly<{
  byBlock: Record<string, DailyWorkBlockBudgetDto>;
  plannedMinutes: number;
  remainingSeconds: number;
  coreCompleted: number;
  coreTotal: number;
  attributedSeconds: number;
  unallocatedSeconds: number;
}>;

export type AssignTaskToBlockInput = Readonly<{ taskId: string }>;
export type UpdateWorkBlockStatusInput = Readonly<{ action: "start" | "finish_early" | "skip" }>;
export type CreateTodayMeetingInput = Readonly<{
  title: string;
  startLocalTime: string;
  endLocalTime: string;
}>;
export type StartTimerInput = Readonly<{
  taskId: string;
  workBlockId?: string;
  /** ISO instant for "I started earlier"; omitted means now. */
  startedAt?: string;
}>;
export type SwitchTimerInput = StartTimerInput & Readonly<{ sessionId: string }>;
