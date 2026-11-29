import type { DailyWorkBlock } from "@ega/domain";
import type { WorkBlockExecution } from "../shared/execution-evidence";

export type WorkBlockBudget = WorkBlockExecution & {
  remainingSeconds: number;
  overtimeSeconds: number;
  earlyReleasedMinutes: number;
};

export function buildTodayWorkBlockBudgets(
  blocks: readonly Pick<DailyWorkBlock, "id" | "kind" | "status" | "budgetMinutes" | "endsAt" | "updatedAt">[],
  evidence: Record<string, WorkBlockExecution>,
  canonicalTrackedTodaySeconds: number,
) {
  let attributedSeconds = 0;
  let plannedMinutes = 0;
  let remainingSeconds = 0;
  let coreCompleted = 0;
  let coreTotal = 0;
  const byBlock: Record<string, WorkBlockBudget> = {};
  for (const block of blocks) {
    if (block.kind === "break") continue;
    if (block.kind === "core") {
      coreTotal += 1;
      if (block.status === "completed") coreCompleted += 1;
    }
    const execution = evidence[block.id] ?? { trackedSeconds: 0, taskSeconds: {} };
    const budgetSeconds = block.budgetMinutes * 60;
    const unused = Math.max(0, budgetSeconds - execution.trackedSeconds);
    const terminal = block.status === "completed" || block.status === "skipped";
    const scheduledRemainderMinutes = block.updatedAt
      ? Math.max(0, Math.floor((Date.parse(block.endsAt) - Date.parse(block.updatedAt)) / 60000))
      : 0;
    byBlock[block.id] = {
      ...execution,
      remainingSeconds: unused,
      overtimeSeconds: Math.max(0, execution.trackedSeconds - budgetSeconds),
      earlyReleasedMinutes: terminal ? Math.min(Math.floor(unused / 60), scheduledRemainderMinutes) : 0,
    };
    plannedMinutes += block.budgetMinutes;
    attributedSeconds += execution.trackedSeconds;
    if (!terminal) remainingSeconds += unused;
  }
  return {
    byBlock,
    plannedMinutes,
    remainingSeconds,
    coreCompleted,
    coreTotal,
    attributedSeconds,
    unallocatedSeconds: canonicalTrackedTodaySeconds - attributedSeconds,
  };
}

export type TodayWorkBlockBudgets = ReturnType<typeof buildTodayWorkBlockBudgets>;
