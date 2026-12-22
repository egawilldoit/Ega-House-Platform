import type { McpFindUntrackedTimeInput, McpTimerListInput } from "./timer-history";
import { randomUUID } from "node:crypto";

import type { AuthInfo } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  writeMcpAuditEvent,
  type McpAuditEventInput,
} from "@/lib/mcp/audit-repository";
import { readPrincipalFromAuthInfo } from "@/lib/mcp/auth-info";
import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import {
  consumeMcpRateLimit,
  type McpRateLimitResult,
} from "@/lib/mcp/rate-limit-repository";
import type { createMcpReadToolHandlers } from "@/lib/mcp/read-tool-handlers";

type BaseReadHandlers = ReturnType<typeof createMcpReadToolHandlers>;

type ProtocolContext = {
  requestId?: string | number;
};

export type AuditedReadHandlerDependencies = {
  createUserClient: (accessToken: string) => SupabaseClient<McpDatabase>;
  consumeRateLimit: (
    client: SupabaseClient<McpDatabase>,
    toolName: string,
  ) => Promise<McpRateLimitResult>;
  writeAudit: typeof writeMcpAuditEvent;
  nowMs: () => number;
  createRequestId: () => string;
};

function stableErrorResult(
  code: "DEPENDENCY_UNAVAILABLE" | "RATE_LIMITED",
  message: string,
  extra: Record<string, unknown> = {},
): CallToolResult {
  const payload = {
    ok: false,
    error: { code, message },
    ...extra,
  };

  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    isError: true,
  };
}

function auditUnavailableResult(): CallToolResult {
  return stableErrorResult(
    "DEPENDENCY_UNAVAILABLE",
    "EGA House audit persistence is temporarily unavailable.",
  );
}

function rateLimitUnavailableResult(): CallToolResult {
  return stableErrorResult(
    "DEPENDENCY_UNAVAILABLE",
    "EGA House rate limiting is temporarily unavailable.",
  );
}

function rateLimitedResult(retryAfterSeconds: number): CallToolResult {
  return stableErrorResult(
    "RATE_LIMITED",
    "EGA House MCP rate limit exceeded.",
    { retryAfterSeconds },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getResultCount(result: CallToolResult): number | undefined {
  const structured = result.structuredContent;
  if (!isRecord(structured)) return undefined;
  const count = structured.count;
  return typeof count === "number" && Number.isInteger(count) && count >= 0
    ? count
    : undefined;
}

function getRetryAfterSeconds(result: CallToolResult): number | undefined {
  const structured = result.structuredContent;
  if (!isRecord(structured)) return undefined;
  const value = structured.retryAfterSeconds;
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function getErrorCode(result: CallToolResult): string | undefined {
  if (!result.isError || !isRecord(result.structuredContent)) return undefined;
  const error = result.structuredContent.error;
  if (!isRecord(error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function getOutcome(result: CallToolResult, errorCode: string | undefined) {
  if (!result.isError) return "success" as const;
  if (errorCode === "RATE_LIMITED" || errorCode === "PERMISSION_DENIED") {
    return "denied" as const;
  }
  return "error" as const;
}

function normalizeRequestId(
  context: ProtocolContext | undefined,
  createRequestId: () => string,
): string {
  const requestId = context?.requestId;
  if (typeof requestId === "string" && requestId.trim() !== "") {
    return requestId.slice(0, 64);
  }
  if (typeof requestId === "number" && Number.isFinite(requestId)) {
    return String(requestId).slice(0, 64);
  }
  return createRequestId().slice(0, 64);
}

function durationMs(start: number, end: number): number {
  return Math.max(0, Math.round(end - start));
}

function buildAuditMetadata(
  resultCount: number | undefined,
  retryAfterSeconds: number | undefined,
): NonNullable<McpAuditEventInput["metadata"]> {
  if (resultCount !== undefined) return { resultCount };
  if (retryAfterSeconds !== undefined) return { retryAfterSeconds };
  return {};
}

const DEFAULT_DEPENDENCIES: AuditedReadHandlerDependencies = {
  createUserClient: () => {
    throw new Error("MCP audit user client dependency is not configured.");
  },
  consumeRateLimit: consumeMcpRateLimit,
  writeAudit: writeMcpAuditEvent,
  nowMs: () => performance.now(),
  createRequestId: randomUUID,
};

export function createAuditedMcpReadHandlers(
  handlers: BaseReadHandlers,
  dependencies: AuditedReadHandlerDependencies = DEFAULT_DEPENDENCIES,
) {
  async function execute(
    toolName: string,
    authInfo: AuthInfo | undefined,
    context: ProtocolContext | undefined,
    callTool: () => Promise<CallToolResult>,
  ): Promise<CallToolResult> {
    let principal;
    try {
      if (!authInfo) return await callTool();
      principal = readPrincipalFromAuthInfo(authInfo);
    } catch {
      return await callTool();
    }

    const client = dependencies.createUserClient(authInfo.token);
    const startedAt = dependencies.nowMs();
    let result: CallToolResult;

    try {
      const rateLimit = await dependencies.consumeRateLimit(client, toolName);
      result = rateLimit.allowed
        ? await callTool()
        : rateLimitedResult(rateLimit.retryAfterSeconds);
    } catch {
      result = rateLimitUnavailableResult();
    }

    const endedAt = dependencies.nowMs();
    const errorCode = getErrorCode(result);
    const metadata = buildAuditMetadata(
      getResultCount(result),
      getRetryAfterSeconds(result),
    );
    const auditInput: McpAuditEventInput = {
      principal,
      requestId: normalizeRequestId(context, dependencies.createRequestId),
      toolName,
      outcome: getOutcome(result, errorCode),
      durationMs: durationMs(startedAt, endedAt),
      errorCode,
      metadata,
    };

    try {
      await dependencies.writeAudit(client, auditInput);
    } catch {
      return auditUnavailableResult();
    }

    return result;
  }

  return {
    getCapabilities(
      authInfo: AuthInfo | undefined,
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_get_capabilities",
        authInfo,
        context,
        () => handlers.getCapabilities(authInfo),
      );
    },

    listProjects(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["listProjects"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_list_projects",
        authInfo,
        context,
        () => handlers.listProjects(authInfo, input),
      );
    },

    listGoals(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["listGoals"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_list_goals",
        authInfo,
        context,
        () => handlers.listGoals(authInfo, input),
      );
    },

    listTasks(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["listTasks"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_list_tasks",
        authInfo,
        context,
        () => handlers.listTasks(authInfo, input),
      );
    },

    getWeeklyReview(authInfo: AuthInfo | undefined, input: Parameters<BaseReadHandlers["getWeeklyReview"]>[1], context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_get_weekly_review", authInfo, context, () => handlers.getWeeklyReview(authInfo, input)); },
    search(authInfo: AuthInfo | undefined, input: Parameters<BaseReadHandlers["search"]>[1], context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_search", authInfo, context, () => handlers.search(authInfo, input)); },
    listQuickNotes(authInfo: AuthInfo | undefined, input: Parameters<BaseReadHandlers["listQuickNotes"]>[1], context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_list_quick_notes", authInfo, context, () => handlers.listQuickNotes(authInfo, input)); },
    getWorkspaceHealth(authInfo: AuthInfo | undefined, context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_get_workspace_health", authInfo, context, () => handlers.getWorkspaceHealth(authInfo)); },
    analyticsWork(authInfo: AuthInfo | undefined, input: Parameters<BaseReadHandlers["analyticsWork"]>[1], context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_analytics_work", authInfo, context, () => handlers.analyticsWork(authInfo, input)); },
    analyticsMoney(authInfo: AuthInfo | undefined, input: Parameters<BaseReadHandlers["analyticsMoney"]>[1], context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_analytics_money", authInfo, context, () => handlers.analyticsMoney(authInfo, input)); },
    getCalendarSyncStatus(authInfo: AuthInfo | undefined, input: Parameters<BaseReadHandlers["getCalendarSyncStatus"]>[1], context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_get_calendar_sync_status", authInfo, context, () => handlers.getCalendarSyncStatus(authInfo, input)); },
    previewTaskReschedule(authInfo: AuthInfo | undefined, input: Parameters<BaseReadHandlers["previewTaskReschedule"]>[1], context?: ProtocolContext): Promise<CallToolResult> { return execute("ega_preview_task_reschedule", authInfo, context, () => handlers.previewTaskReschedule(authInfo, input)); },
    getTask(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["getTask"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_get_task",
        authInfo,
        context,
        () => handlers.getTask(authInfo, input),
      );
    },

    getTodayPlan(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["getTodayPlan"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_get_today_plan",
        authInfo,
        context,
        () => handlers.getTodayPlan(authInfo, input),
      );
    },

    previewTodayPlan(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["previewTodayPlan"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_preview_today_plan",
        authInfo,
        context,
        () => handlers.previewTodayPlan(authInfo, input),
      );
    },

    listTimerSessions(
      authInfo: AuthInfo | undefined,
      input: McpTimerListInput,
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_list_timer_sessions",
        authInfo,
        context,
        () => handlers.listTimerSessions(authInfo, input),
      );
    },

    findUntrackedTime(
      authInfo: AuthInfo | undefined,
      input: McpFindUntrackedTimeInput,
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_find_untracked_time",
        authInfo,
        context,
        () => handlers.findUntrackedTime(authInfo, input),
      );
    },

    personalOpsSummary(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["personalOpsSummary"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_personal_ops_summary",
        authInfo,
        context,
        () => handlers.personalOpsSummary(authInfo, input),
      );
    },

    personalOpsExpensesList(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["personalOpsExpensesList"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_personal_ops_expenses_list",
        authInfo,
        context,
        () => handlers.personalOpsExpensesList(authInfo, input),
      );
    },

    personalOpsCheckinGet(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["personalOpsCheckinGet"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_personal_ops_checkin_get",
        authInfo,
        context,
        () => handlers.personalOpsCheckinGet(authInfo, input),
      );
    },

    getMoneyExpense(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["getMoneyExpense"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_get",
        authInfo,
        context,
        () => handlers.getMoneyExpense(authInfo, input),
      );
    },

    listMoneyLedger(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["listMoneyLedger"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_ledger_list",
        authInfo,
        context,
        () => handlers.listMoneyLedger(authInfo, input),
      );
    },

    moneyState(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyState"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_state",
        authInfo,
        context,
        () => handlers.moneyState(authInfo, input),
      );
    },

    moneyPreviewPurchase(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyPreviewPurchase"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute("ega_money_preview_purchase", authInfo, context, () => handlers.moneyPreviewPurchase(authInfo, input));
    },

    moneyMatchCharge(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyMatchCharge"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute("ega_money_match_charge", authInfo, context, () => handlers.moneyMatchCharge(authInfo, input));
    },

    moneyReconcile(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyReconcile"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute("ega_money_reconcile", authInfo, context, () => handlers.moneyReconcile(authInfo, input));
    },

    moneyOperationStatus(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyOperationStatus"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute("ega_money_operation_status", authInfo, context, () => handlers.moneyOperationStatus(authInfo, input));
    },

    moneyRolloverPreview(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyRolloverPreview"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_rollover_preview",
        authInfo,
        context,
        () => handlers.moneyRolloverPreview(authInfo, input),
      );
    },
    moneyRolloverVariances(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyRolloverVariances"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_rollover_variances",
        authInfo,
        context,
        () => handlers.moneyRolloverVariances(authInfo, input),
      );
    },
    moneyMovementList(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyMovementList"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_movement_list",
        authInfo,
        context,
        () => handlers.moneyMovementList(authInfo, input),
      );
    },

    moneyMovementGet(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyMovementGet"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_movement_get",
        authInfo,
        context,
        () => handlers.moneyMovementGet(authInfo, input),
      );
    },

    moneyBudgetGet(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyBudgetGet"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_budget_get",
        authInfo,
        context,
        () => handlers.moneyBudgetGet(authInfo, input),
      );
    },

    moneyCoffeeWindow(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyCoffeeWindow"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_coffee_window",
        authInfo,
        context,
        () => handlers.moneyCoffeeWindow(authInfo, input),
      );
    },

    moneyCoffeeVisitList(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyCoffeeVisitList"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_coffee_visits_list",
        authInfo,
        context,
        () => handlers.moneyCoffeeVisitList(authInfo, input),
      );
    },

    moneyObligationsList(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyObligationsList"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_obligations_list",
        authInfo,
        context,
        () => handlers.moneyObligationsList(authInfo, input),
      );
    },

    moneyObligationGet(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyObligationGet"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_obligation_get",
        authInfo,
        context,
        () => handlers.moneyObligationGet(authInfo, input),
      );
    },

    moneyObligationTemplatesList(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyObligationTemplatesList"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_obligation_templates_list",
        authInfo,
        context,
        () => handlers.moneyObligationTemplatesList(authInfo, input),
      );
    },

    moneyObligationsSummary(
      authInfo: AuthInfo | undefined,
      input: Parameters<BaseReadHandlers["moneyObligationsSummary"]>[1],
      context?: ProtocolContext,
    ): Promise<CallToolResult> {
      return execute(
        "ega_money_obligation_summary",
        authInfo,
        context,
        () => handlers.moneyObligationsSummary(authInfo, input),
      );
    },
  };
}
