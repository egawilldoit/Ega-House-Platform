import { readWeeklyReview, type WeeklyReviewInput } from "./weekly-review";
import { getTaskCalendarSyncStatus, previewTaskReschedule, type CalendarStatusQuery, type PreviewTaskRescheduleInput } from "@ega/application/calendar-sync/task-status";
import { SupabaseCalendarTaskStatusRepository } from "@ega/data-access/calendar/task-status";
import {
  findUntrackedTime as findUntrackedTimeInHistory,
  listTimerHistory,
  type McpFindUntrackedTimeInput,
  type McpTimerListInput,
} from "./timer-history";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { readPrincipalFromAuthInfo } from "@/lib/mcp/auth-info";
import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import { createMcpMoneyHandlers, type McpMoneyMovementListInput, type McpMoneyStateInput } from "@/lib/mcp/money/handlers";
import {
  listMcpGoals,
  listMcpProjects,
  listMcpTasks,
  type McpGoal,
  type McpGoalFilters,
  type McpProject,
  type McpTask,
  type McpTaskFilters,
} from "@/lib/mcp/read-repository";
import {
  createAuthenticatedActor,
  getTaskReadModel,
  getTodayPlan as getTodayPlanFromApplication,
  listInboxItems,
  previewTodayPlanChanges,
  resolveFrictionEvidenceWindow,
} from "@ega/application";
import { getFrictionRadarReadModel } from "@ega/application/friction/stale-blocked-signals";
import { FRICTION_NEGLECTED_GOAL_WINDOW_DAYS } from "@ega/domain/friction";
import { loadMoneyAnalyticsReport, loadMoneyDrilldownSlice } from "@ega/application/analytics/money-report";
import { validateCustomDateRange, type MoneyDrilldownQuery, type WorkDrilldownQuery } from "@ega/application/analytics/ports";
import { loadWorkAnalyticsReport, loadWorkDrilldownSlice } from "@ega/application/analytics/work-report";
import { SupabaseMoneyAnalyticsRepository } from "@ega/data-access/analytics/money-adapter";
import { SupabaseWorkAnalyticsRepository } from "@ega/data-access/analytics/work-adapter";
import { isIsoDate, isValidIANATimeZone } from "@ega/domain/time-context";
import {
  SupabaseExecutionEvidenceRepository,
  SupabaseFrictionRepository,
  SupabaseInboxRepository,
  SupabaseMoneyRepository,
  SupabaseObligationRepository,
  SupabaseTasksRepository,
  SupabaseTimeContextRepository,
  SupabaseTodayReadPort,
} from "@ega/data-access";
import {
  searchMcpWorkspace,
  type McpWorkspaceSearchInput,
} from "@/lib/mcp/workspace-search";
import {
  McpToolAuthorizationError,
  requireMcpPermission,
} from "@/lib/mcp/tool-authorization";

import type {
  MoneyChargeMatchInput,
  MoneyMonthlySummary,
  MoneyPurchasePreviewInput,
  MoneyReconciliationInput,
} from "./money/purchase-input";

export type McpReadToolDependencies = {
  createUserClient: (accessToken: string) => SupabaseClient<McpDatabase>;
  listProjects: typeof listMcpProjects;
  listGoals: typeof listMcpGoals;
  listTasks: typeof listMcpTasks;
  getTask?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    taskId: string,
  ) => ReturnType<typeof getTaskReadModel>;
  getTodayPlan?: (client: SupabaseClient<McpDatabase>, ownerUserId: string, date: string) => Promise<unknown>;
  listTimerSessions?: (client: SupabaseClient<McpDatabase>, ownerUserId: string, limit: number) => Promise<unknown>;
  personalOpsSummary?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    context: { date?: string; timezone?: string },
  ) => Promise<unknown>;
  personalOpsExpensesList?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    query: { itemLabel?: string; from?: string; to?: string; timezone?: string; limit?: number; offset?: number },
  ) => Promise<unknown>;
  personalOpsCheckinGet?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    localDate: string,
    timezone: string,
  ) => Promise<unknown>;
  /** Deterministic clock injection for period/date resolution in tests. */
  now?: () => Date;
  moneyObligationsList?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    query: {
      kind?: string;
      state?: string;
      dueFrom?: string;
      dueTo?: string;
      limit?: number;
    },
  ) => Promise<unknown>;
  moneyObligationGet?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    obligationId: string,
  ) => Promise<unknown>;
  moneyObligationTemplatesList?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    query: { kind?: string; includeArchived?: boolean },
  ) => Promise<unknown>;
  moneyObligationsSummary?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    query: { cutoff: string },
  ) => Promise<unknown>;
  searchWorkspace?: typeof searchMcpWorkspace;
  listQuickNotes?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
    input: McpQuickNotesListInput,
  ) => Promise<unknown>;
  getWorkspaceHealth?: (
    client: SupabaseClient<McpDatabase>,
    ownerUserId: string,
  ) => Promise<unknown>;
};

export type McpQuickNotesListInput = {
  query?: string;
  status?: "new" | "reviewing" | "converted" | "archived";
  projectId?: string;
  limit?: number;
};

export type { McpWorkspaceSearchInput };

const DEFAULT_DEPENDENCIES: McpReadToolDependencies = {
  createUserClient: () => {
    throw new Error("MCP user client dependency is not configured.");
  },
  listProjects: listMcpProjects,
  listGoals: listMcpGoals,
  listTasks: listMcpTasks,
  getTask: (client, ownerUserId, taskId) =>
    getTaskReadModel(
      { userId: ownerUserId },
      new SupabaseTasksRepository(client as never),
      taskId,
    ),
};

type ToolErrorCode =
  | "UNAUTHENTICATED"
  | "PERMISSION_DENIED"
  | "NOT_FOUND"
  | "INVALID_ARGUMENT"
  | "DEPENDENCY_UNAVAILABLE"
  | "INTERNAL_ERROR";

/** A caller-supplied date/timezone/identifier failure, not an outage. */
export class McpInvalidArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpInvalidArgumentError";
  }
}

export type McpAnalyticsWorkInput = {
  range?: "7d" | "30d" | "90d" | "ytd";
  from?: string;
  to?: string;
  timezone?: string;
  actor?: "owner" | "all";
  includeDetails?: boolean;
  drilldown?: WorkDrilldownQuery;
  detailLimit?: number;
};

export type McpAnalyticsMoneyInput = {
  mode?: "periods" | "calendar";
  range?: "3p" | "6p" | "30d" | "90d" | "ytd";
  from?: string;
  to?: string;
  timezone?: string;
  includeDetails?: boolean;
  drilldown?: MoneyDrilldownQuery;
  detailLimit?: number;
};

function validateAnalyticsWindow(input: { from?: string; to?: string; timezone?: string }): void {
  const custom = validateCustomDateRange(input.from, input.to);
  if (!custom.ok) throw new McpInvalidArgumentError(custom.message);
  if (input.timezone !== undefined && !isValidIANATimeZone(input.timezone)) {
    throw new McpInvalidArgumentError("timezone must be a valid IANA timezone.");
  }
}

function validateDetailLimit(detailLimit: number | undefined): number {
  if (detailLimit === undefined) return 25;
  if (!Number.isInteger(detailLimit) || detailLimit < 1 || detailLimit > 100) {
    throw new McpInvalidArgumentError("detailLimit must be an integer between 1 and 100.");
  }
  return detailLimit;
}

function validateWorkDrilldown(drilldown: WorkDrilldownQuery | undefined): void {
  if (!drilldown) return;
  switch (drilldown.kind) {
    case "day":
      if (!isIsoDate(drilldown.localDate)) throw new McpInvalidArgumentError("drilldown.localDate must be a real calendar date in YYYY-MM-DD form.");
      return;
    case "week":
      if (!isIsoDate(drilldown.weekStart)) throw new McpInvalidArgumentError("drilldown.weekStart must be a real calendar date in YYYY-MM-DD form.");
      return;
    case "heatmapCell":
      if (!Number.isInteger(drilldown.dayOfWeek) || drilldown.dayOfWeek < 0 || drilldown.dayOfWeek > 6
        || !Number.isInteger(drilldown.hour) || drilldown.hour < 0 || drilldown.hour > 23) {
        throw new McpInvalidArgumentError("drilldown.dayOfWeek must be 0..6 and drilldown.hour must be 0..23.");
      }
      return;
    case "project":
    case "goal":
    case "area":
      if (typeof drilldown.id !== "string" || drilldown.id.trim() === "") {
        throw new McpInvalidArgumentError("drilldown.id must be a non-empty string.");
      }
      return;
  }
}

function validateMoneyDrilldown(drilldown: MoneyDrilldownQuery | undefined): void {
  if (!drilldown) return;
  switch (drilldown.kind) {
    case "period":
      if (typeof drilldown.periodId !== "string" || drilldown.periodId.trim() === "") {
        throw new McpInvalidArgumentError("drilldown.periodId must be a non-empty string.");
      }
      return;
    case "day":
      if (!isIsoDate(drilldown.localDate)) throw new McpInvalidArgumentError("drilldown.localDate must be a real calendar date in YYYY-MM-DD form.");
      return;
    case "week":
      if (!isIsoDate(drilldown.weekStart)) throw new McpInvalidArgumentError("drilldown.weekStart must be a real calendar date in YYYY-MM-DD form.");
      return;
    case "category":
      if (typeof drilldown.category !== "string" || drilldown.category.trim() === "") {
        throw new McpInvalidArgumentError("drilldown.category must be a non-empty string.");
      }
      return;
    case "merchant":
      if (typeof drilldown.label !== "string" || drilldown.label.trim() === "") {
        throw new McpInvalidArgumentError("drilldown.label must be a non-empty string.");
      }
      return;
  }
}

/** A valid request for a row that is not visible to this verified owner. */
export class McpNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpNotFoundError";
  }
}

type ToolErrorPayload = {
  ok: false;
  error: {
    code: ToolErrorCode;
    message: string;
  };
};

function resultFromPayload(payload: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function errorResult(error: unknown): CallToolResult {
  let payload: ToolErrorPayload;

  if (error instanceof McpToolAuthorizationError) {
    payload = {
      ok: false,
      error: { code: error.code, message: error.message },
    };
  } else if (error instanceof McpInvalidArgumentError) {
    payload = {
      ok: false,
      error: { code: "INVALID_ARGUMENT", message: error.message },
    };
  } else if (error instanceof McpNotFoundError) {
    payload = {
      ok: false,
      error: { code: "NOT_FOUND", message: error.message },
    };
  } else if (
    error instanceof Error
    && error.message.startsWith("Failed to load EGA ")
  ) {
    payload = {
      ok: false,
      error: {
        code: "DEPENDENCY_UNAVAILABLE",
        message: "EGA House data is temporarily unavailable.",
      },
    };
  } else {
    payload = {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "The MCP tool could not complete the request.",
      },
    };
  }

  return {
    ...resultFromPayload(payload as unknown as Record<string, unknown>),
    isError: true,
  };
}

function requirePrincipal(authInfo: AuthInfo | undefined) {
  if (!authInfo) {
    throw new McpToolAuthorizationError(
      "UNAUTHENTICATED",
      "Authentication is required for this tool.",
    );
  }

  try {
    return readPrincipalFromAuthInfo(authInfo);
  } catch {
    throw new McpToolAuthorizationError(
      "UNAUTHENTICATED",
      "Authentication is required for this tool.",
    );
  }
}

function createClient(
  dependencies: McpReadToolDependencies,
  authInfo: AuthInfo,
): SupabaseClient<McpDatabase> {
  return dependencies.createUserClient(authInfo.token);
}

export function createMcpReadToolHandlers(
  dependencies: McpReadToolDependencies = DEFAULT_DEPENDENCIES,
  writesEnabled = false,
) {
  const moneyHandlers = createMcpMoneyHandlers({
    createUserClient: dependencies.createUserClient,
    now: dependencies.now,
  });

  return {
    async getWeeklyReview(authInfo: AuthInfo | undefined, input: WeeklyReviewInput): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        requireMcpPermission(authInfo, "timer.read");
        if (input.weekOf !== undefined && !isIsoDate(input.weekOf)) throw new McpInvalidArgumentError("weekOf must be a real calendar date in YYYY-MM-DD form.");
        if (input.timezone !== undefined && !isValidIANATimeZone(input.timezone)) throw new McpInvalidArgumentError("timezone must be a valid IANA timezone.");
        const review = await readWeeklyReview(createClient(dependencies, authInfo!) as unknown as SupabaseClient, principal.ownerUserId, input);
        return resultFromPayload({ ok: true, ...review });
      } catch (error) { return errorResult(error); }
    },

    async analyticsWork(authInfo: AuthInfo | undefined, input: McpAnalyticsWorkInput = {}): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        requireMcpPermission(authInfo, "timer.read");
        validateAnalyticsWindow(input);
        validateWorkDrilldown(input.drilldown);
        const detailLimit = validateDetailLimit(input.detailLimit);
        const client = createClient(dependencies, authInfo!);
        const actor = createAuthenticatedActor(principal.ownerUserId);
        const timeContext = new SupabaseTimeContextRepository(client as never);
        const now = dependencies.now?.();
        const range = input.from !== undefined || input.to !== undefined ? "custom" as const : input.range;
        const reportResult = await loadWorkAnalyticsReport(
          new SupabaseWorkAnalyticsRepository(client as never),
          timeContext,
          actor,
          {
            // Default to every actor on MCP: retro-logged sessions via
            // ega_log_timer_session run under the OAuth JWT and are stamped
            // `actor_kind = 'agent'`, while Weekly Review counts them as owner
            // work. Explicit `actor: "owner"` still narrows to owner-only rows.
            range, actor: input.actor ?? "all", timezone: input.timezone,
            from: input.from, to: input.to, includeCheckins: false,
            ...(now ? { now } : {}),
          },
        );
        if (!reportResult.ok) {
          return {
            ...resultFromPayload({
              ok: false,
              error: {
                code: reportResult.code === "validation" ? "INVALID_ARGUMENT" : "DEPENDENCY_UNAVAILABLE",
                message: reportResult.code === "validation" ? reportResult.errorMessage : "EGA House data is temporarily unavailable.",
              },
            }),
            isError: true,
          };
        }
        const report = reportResult.data;
        let drilldownPayload: Record<string, unknown> | undefined;
        if (input.drilldown) {
          const sliceResult = await loadWorkDrilldownSlice(
            new SupabaseWorkAnalyticsRepository(client as never),
            timeContext,
            actor,
            {
              range, actor: input.actor ?? "all", timezone: input.timezone,
              from: input.from, to: input.to, includeCheckins: false,
              drilldown: input.drilldown, detailLimit,
              ...(now ? { now } : {}),
            },
          );
          if (!sliceResult.ok) {
            return {
              ...resultFromPayload({
                ok: false,
                error: {
                  code: sliceResult.code === "validation" ? "INVALID_ARGUMENT" : "DEPENDENCY_UNAVAILABLE",
                  message: sliceResult.code === "validation" ? sliceResult.errorMessage : "EGA House data is temporarily unavailable.",
                },
              }),
              isError: true,
            };
          }
          drilldownPayload = { query: input.drilldown, ...sliceResult.data };
        }
        if (input.includeDetails) {
          return resultFromPayload({ ok: true, ...report, ...(drilldownPayload ? { drilldown: drilldownPayload } : {}) });
        }
        const summary = {
          range: report.range, actor: report.actor, timezone: report.timezone,
          localToday: report.localToday, generatedAtIso: report.generatedAtIso,
          window: report.window, previousWindow: report.previousWindow,
          focus: report.focus, allocation: report.allocation,
          planVsReality: report.planVsReality, throughput: report.throughput,
        };
        return resultFromPayload({ ok: true, ...summary, ...(drilldownPayload ? { drilldown: drilldownPayload } : {}) });
      } catch (error) { return errorResult(error); }
    },

    async analyticsMoney(authInfo: AuthInfo | undefined, input: McpAnalyticsMoneyInput = {}): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        validateAnalyticsWindow(input);
        validateMoneyDrilldown(input.drilldown);
        const detailLimit = validateDetailLimit(input.detailLimit);
        const client = createClient(dependencies, authInfo!);
        const actor = createAuthenticatedActor(principal.ownerUserId);
        const timeContext = new SupabaseTimeContextRepository(client as never);
        const now = dependencies.now?.();
        const hasCustom = input.from !== undefined || input.to !== undefined;
        const mode = input.mode ?? (hasCustom ? "calendar" : "periods");
        const range = hasCustom ? "custom" as const : input.range;
        const repository = new SupabaseMoneyAnalyticsRepository(client as never);
        const reportResult = await loadMoneyAnalyticsReport(repository, timeContext, actor, {
          mode, range, timezone: input.timezone, from: input.from, to: input.to,
          ...(now ? { now } : {}),
        });
        if (!reportResult.ok) {
          return {
            ...resultFromPayload({
              ok: false,
              error: {
                code: reportResult.code === "validation" ? "INVALID_ARGUMENT" : "DEPENDENCY_UNAVAILABLE",
                message: reportResult.code === "validation" ? reportResult.errorMessage : "EGA House data is temporarily unavailable.",
              },
            }),
            isError: true,
          };
        }
        const report = reportResult.data;
        let drilldownPayload: Record<string, unknown> | undefined;
        if (input.drilldown && report.available) {
          const sliceResult = await loadMoneyDrilldownSlice(repository, timeContext, actor, {
            mode, range, timezone: input.timezone, from: input.from, to: input.to,
            drilldown: input.drilldown, detailLimit,
            ...(now ? { now } : {}),
          });
          if (!sliceResult.ok) {
            return {
              ...resultFromPayload({
                ok: false,
                error: {
                  code: sliceResult.code === "validation" ? "INVALID_ARGUMENT" : "DEPENDENCY_UNAVAILABLE",
                  message: sliceResult.code === "validation" ? sliceResult.errorMessage : "EGA House data is temporarily unavailable.",
                },
              }),
              isError: true,
            };
          }
          drilldownPayload = { query: input.drilldown, limit: detailLimit, ...sliceResult.data };
        }
        if (!report.available) {
          return resultFromPayload({
            ok: true, available: false, reason: report.reason, currency: report.currency, window: report.window,
            ...(drilldownPayload ? { drilldown: drilldownPayload } : {}),
          });
        }
        if (input.includeDetails) {
          return resultFromPayload({ ok: true, ...report, ...(drilldownPayload ? { drilldown: drilldownPayload } : {}) });
        }
        const summary = {
          available: report.available, currency: report.currency, window: report.window,
          cashflow: report.cashflow, spendingSplit: report.spendingSplit,
          dailyDiscipline: report.dailyDiscipline, categoryDrift: report.categoryDrift,
          habits: report.habits, fixedObligations: report.fixedObligations,
          periodSeries: report.periodSeries,
        };
        return resultFromPayload({ ok: true, ...summary, ...(drilldownPayload ? { drilldown: drilldownPayload } : {}) });
      } catch (error) { return errorResult(error); }
    },

    async getCalendarSyncStatus(authInfo: AuthInfo | undefined, input: CalendarStatusQuery): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        const client = createClient(dependencies, authInfo!);
        const result = await getTaskCalendarSyncStatus(createAuthenticatedActor(principal.ownerUserId), new SupabaseCalendarTaskStatusRepository(client as never), input);
        return result.ok ? resultFromPayload({ ok: true, ...result.data }) : { ...resultFromPayload({ ok: false, error: { code: result.code, message: result.errorMessage } }), isError: true };
      } catch (error) { return errorResult(error); }
    },
    async previewTaskReschedule(authInfo: AuthInfo | undefined, input: PreviewTaskRescheduleInput): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        const client = createClient(dependencies, authInfo!);
        const result = await previewTaskReschedule(createAuthenticatedActor(principal.ownerUserId), { repository: new SupabaseCalendarTaskStatusRepository(client as never), timeContext: new SupabaseTimeContextRepository(client as never) }, input);
        return result.ok ? resultFromPayload({ ok: true, ...result.data }) : { ...resultFromPayload({ ok: false, error: { code: result.code, message: result.errorMessage } }), isError: true };
      } catch (error) { return errorResult(error); }
    },

    async getCapabilities(
      authInfo: AuthInfo | undefined,
    ): Promise<CallToolResult> {
      try {
        const principal = requirePrincipal(authInfo);
        return resultFromPayload({
          ok: true,
          permissionProfile: principal.permissionProfile,
          permissionsVersion: principal.permissionsVersion,
          permissions: [...principal.permissions],
          writesEnabled,
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    async listProjects(
      authInfo: AuthInfo | undefined,
      input: { limit?: number },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "projects.read");
        const projects: McpProject[] = await dependencies.listProjects(
          createClient(dependencies, authInfo!),
          principal.ownerUserId,
          input.limit,
        );
        return resultFromPayload({
          ok: true,
          projects,
          count: projects.length,
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    async listGoals(
      authInfo: AuthInfo | undefined,
      input: McpGoalFilters,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "goals.read");
        const goals: McpGoal[] = await dependencies.listGoals(
          createClient(dependencies, authInfo!),
          principal.ownerUserId,
          input,
        );
        return resultFromPayload({ ok: true, goals, count: goals.length });
      } catch (error) {
        return errorResult(error);
      }
    },

    async listTasks(
      authInfo: AuthInfo | undefined,
      input: McpTaskFilters,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        const tasks: McpTask[] = await dependencies.listTasks(
          createClient(dependencies, authInfo!),
          principal.ownerUserId,
          input,
        );
        return resultFromPayload({ ok: true, tasks, count: tasks.length });
      } catch (error) {
        return errorResult(error);
      }
    },

    async search(
      authInfo: AuthInfo | undefined,
      input: McpWorkspaceSearchInput,
    ): Promise<CallToolResult> {
      try {
        const principal = requirePrincipal(authInfo);
        const scope = input.scope ?? "all";
        const permissions = principal.permissions;
        const has = (permission: string) => permissions.includes(permission as never);
        const allowedKinds = new Set<"tasks" | "projects" | "goals" | "quickNotes">();

        if (scope === "all") {
          if (!has("tasks.read") && !has("projects.read") && !has("goals.read")) {
            throw new McpToolAuthorizationError(
              "PERMISSION_DENIED",
              "The active EGA grant does not allow tasks.read, projects.read, or goals.read.",
            );
          }
          if (has("tasks.read")) {
            allowedKinds.add("tasks");
            allowedKinds.add("quickNotes");
          }
          if (has("projects.read")) allowedKinds.add("projects");
          if (has("goals.read")) allowedKinds.add("goals");
        } else if (scope === "tasks" || scope === "quick_notes") {
          requireMcpPermission(authInfo, "tasks.read");
          allowedKinds.add(scope === "tasks" ? "tasks" : "quickNotes");
        } else if (scope === "projects") {
          requireMcpPermission(authInfo, "projects.read");
          allowedKinds.add("projects");
        } else {
          requireMcpPermission(authInfo, "goals.read");
          allowedKinds.add("goals");
        }

        const query = (input.query ?? "").trim();
        if (query.length < 1 || query.length > 120) {
          throw new McpInvalidArgumentError("query must be between 1 and 120 characters.");
        }
        if (
          input.limitPerKind !== undefined
          && (!Number.isInteger(input.limitPerKind) || input.limitPerKind < 1 || input.limitPerKind > 25)
        ) {
          throw new McpInvalidArgumentError("limitPerKind must be an integer between 1 and 25.");
        }

        const results = await (dependencies.searchWorkspace ?? searchMcpWorkspace)(
          createClient(dependencies, authInfo!),
          principal.ownerUserId,
          { query, scope, limitPerKind: input.limitPerKind },
          allowedKinds,
        );
        return resultFromPayload({ ok: true, ...results });
      } catch (error) {
        return errorResult(error);
      }
    },

    async listQuickNotes(
      authInfo: AuthInfo | undefined,
      input: McpQuickNotesListInput,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        const limit = input?.limit ?? 25;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
          throw new McpInvalidArgumentError("limit must be an integer between 1 and 100.");
        }
        if (input?.query !== undefined && (input.query.trim().length < 1 || input.query.trim().length > 120)) {
          throw new McpInvalidArgumentError("query must be between 1 and 120 characters.");
        }
        const data = await (dependencies.listQuickNotes ?? defaultListQuickNotes)(
          createClient(dependencies, authInfo!),
          principal.ownerUserId,
          input ?? {},
        );
        return resultFromPayload({ ok: true, ...((data as Record<string, unknown>) ?? {}) });
      } catch (error) {
        return errorResult(error);
      }
    },

    async getWorkspaceHealth(
      authInfo: AuthInfo | undefined,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        requireMcpPermission(authInfo, "goals.read");
        requireMcpPermission(authInfo, "timer.read");
        const client = createClient(dependencies, authInfo!);
        let data: unknown;
        if (dependencies.getWorkspaceHealth) {
          data = await dependencies.getWorkspaceHealth(client, principal.ownerUserId);
        } else {
          const actor = createAuthenticatedActor(principal.ownerUserId);
          const now = dependencies.now?.() ?? new Date();
          let evidenceWindow: { startIso: string; endIso: string };
          try {
            const windowResult = await resolveFrictionEvidenceWindow(
              actor,
              new SupabaseTimeContextRepository(client as never),
              { now },
            );
            if (!windowResult.ok) throw new Error(windowResult.errorMessage);
            evidenceWindow = { startIso: windowResult.data.startIso, endIso: windowResult.data.endIso };
          } catch {
            const start = new Date(now.getTime() - FRICTION_NEGLECTED_GOAL_WINDOW_DAYS * 24 * 60 * 60 * 1000);
            evidenceWindow = { startIso: start.toISOString(), endIso: now.toISOString() };
          }
          const result = await getFrictionRadarReadModel(
            actor,
            new SupabaseFrictionRepository(client as never),
            {
              now,
              evidence: {
                window: evidenceWindow,
                repository: new SupabaseExecutionEvidenceRepository(client as never),
                includeOpenSessions: false,
                nowIso: now.toISOString(),
              },
            },
          );
          if (!result.ok) throw new Error("Failed to load EGA workspace health.");
          data = result.data;
        }
        return resultFromPayload({ ok: true, ...((data as Record<string, unknown>) ?? {}) });
      } catch (error) {
        return errorResult(error);
      }
    },

    async getTask(
      authInfo: AuthInfo | undefined,
      input: { taskId: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "tasks.read");
        const result = await (dependencies.getTask ?? DEFAULT_DEPENDENCIES.getTask!)(
          createClient(dependencies, authInfo!),
          principal.ownerUserId,
          input.taskId,
        );
        if (!result.ok) {
          throw new Error("Failed to load EGA task.");
        }
        if (!result.data) {
          return {
            ...resultFromPayload({
              ok: false,
              error: { code: "NOT_FOUND", message: "Task not found." },
            }),
            isError: true,
          };
        }
        return resultFromPayload({ ok: true, task: result.data });
      } catch (error) {
        return errorResult(error);
      }
    },

    async getTodayPlan(
      authInfo: AuthInfo | undefined,
      input: { date?: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.read");
        const client = createClient(dependencies, authInfo!);
        const port = new SupabaseTodayReadPort(client as unknown as never);
        const result = await getTodayPlanFromApplication(
          { userId: principal.ownerUserId } as never,
          port as never,
          new SupabaseTimeContextRepository(client as never),
          { date: input.date, scheduleRepository: port },
        );
        if (!result.ok) {
          return resultFromPayload({
            ok: false,
            error: { code: "DEPENDENCY_UNAVAILABLE", message: "EGA House data is temporarily unavailable." },
          });
        }
        const plan = result.data as unknown as {
          date?: string;
          sections?: { planned?: unknown[]; inProgress?: unknown[]; blocked?: unknown[] };
          suggestions?: { pinned?: unknown[]; inProgress?: unknown[] };
          summary?: unknown;
          activeTimer?: unknown;
        };
        const planned = plan.sections?.planned ?? [];
        const inProgress = plan.sections?.inProgress ?? [];
        const blocked = plan.sections?.blocked ?? [];
        return resultFromPayload({
          ok: true,
          today: plan.date ?? input.date ?? new Date().toISOString().slice(0, 10),
          selectedCount: planned.length + inProgress.length + blocked.length,
          sections: plan.sections ?? { planned: [], inProgress: [], blocked: [] },
          suggestions: plan.suggestions ?? { pinned: [], inProgress: [] },
          summary: plan.summary ?? null,
          activeTimer: plan.activeTimer ?? null,
          ...(result.data.dailySchedule !== undefined ? { dailySchedule: result.data.dailySchedule, budgets: result.data.budgets } : {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    async previewTodayPlan(
      authInfo: AuthInfo | undefined,
      input: {
        date?: string;
        timezone?: string;
        addTaskIds?: string[];
        removeTaskIds?: string[];
        blockAssignments?: Array<{ taskId: string; blockId: string | null }>;
        useSuggestedProposal?: boolean;
      },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.read");
        const client = createClient(dependencies, authInfo!);
        const port = new SupabaseTodayReadPort(client as unknown as never);
        const result = await previewTodayPlanChanges(
          createAuthenticatedActor(principal.ownerUserId),
          {
            todayPort: port as never,
            timeContextRepository: new SupabaseTimeContextRepository(client as never),
            scheduleRepository: port as never,
            taskLookup: new SupabaseTasksRepository(client as never),
          },
          input ?? {},
        );
        if (!result.ok) {
          return {
            ...resultFromPayload({
              ok: false,
              error: { code: result.code === "validation" ? "INVALID_ARGUMENT" : "DEPENDENCY_UNAVAILABLE", message: result.errorMessage },
            }),
            isError: true,
          };
        }
        return resultFromPayload({ ok: true, ...result.data });
      } catch (error) {
        return errorResult(error);
      }
    },

    async listTimerSessions(authInfo: AuthInfo | undefined, input: McpTimerListInput): Promise<CallToolResult> {
      return listTimerHistory(dependencies.createUserClient, authInfo, input);
    },

    async findUntrackedTime(
      authInfo: AuthInfo | undefined,
      input: McpFindUntrackedTimeInput,
    ): Promise<CallToolResult> {
      return findUntrackedTimeInHistory(
        dependencies.createUserClient,
        authInfo,
        input,
        dependencies.now ? { now: dependencies.now() } : {},
      );
    },

    // Personal Operations read tools (PO-13, issue #358). Each tool is
    // fenced by the explicit personal_ops.read grant; old profiles and
    // tokens without that grant are denied without automatic upgrade.
    async personalOpsSummary(
      authInfo: AuthInfo | undefined,
      input: { date?: string; timezone?: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const summary = await (dependencies.personalOpsSummary ?? defaultPersonalOpsSummary)(
          client,
          principal.ownerUserId,
          input ?? {},
        );
        return resultFromPayload({ ok: true, summary });
      } catch (error) {
        return errorResult(error);
      }
    },

    async personalOpsExpensesList(
      authInfo: AuthInfo | undefined,
      input: { itemLabel?: string; from?: string; to?: string; timezone?: string; limit?: number; offset?: number },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const data = await (dependencies.personalOpsExpensesList ?? defaultPersonalOpsExpensesList)(
          client,
          principal.ownerUserId,
          input ?? {},
        );
        return resultFromPayload({ ok: true, ...((data as Record<string, unknown>) ?? {}) });
      } catch (error) {
        return errorResult(error);
      }
    },

    async personalOpsCheckinGet(
      authInfo: AuthInfo | undefined,
      input: { localDate: string; timezone: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const data = await (dependencies.personalOpsCheckinGet ?? defaultPersonalOpsCheckinGet)(
          client,
          principal.ownerUserId,
          input.localDate,
          input.timezone,
        );
        return resultFromPayload({ ok: true, ...((data as Record<string, unknown>) ?? {}) });
      } catch (error) {
        return errorResult(error);
      }
    },

    // MONEY-02 contract names. Both delegate to the canonical expense use
    // cases; `ega_personal_ops_*` names remain for compatibility.
    async getMoneyExpense(
      authInfo: AuthInfo | undefined,
      input: { expenseId: string },
    ): Promise<CallToolResult> {
      return moneyHandlers.getMoneyExpense(authInfo, input);
    },

    async listMoneyLedger(
      authInfo: AuthInfo | undefined,
      input: { itemLabel?: string; from?: string; to?: string; timezone?: string; limit?: number; offset?: number },
    ): Promise<CallToolResult> {
      return moneyHandlers.listMoneyLedger(authInfo, input);
    },

    // Money period context (MONEY-03): the same application state read used by
    // the web surface, fenced by the explicit personal_ops.read grant.
    async moneyState(
      authInfo: AuthInfo | undefined,
      input: McpMoneyStateInput,
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyState(authInfo, input);
    },

    async moneyPreviewPurchase(authInfo: AuthInfo | undefined, input: MoneyPurchasePreviewInput) {
      const result = await moneyHandlers.moneyState(authInfo, { mode: "today" });
      if (result.isError) return result;
      const { monthlySummary: summary } = result.structuredContent as { monthlySummary: MoneyMonthlySummary };
      const flexibleAfterMinor = summary.flexibleSpendingMinor === null
        ? null
        : summary.flexibleSpendingMinor - input.amountMinor;
      return resultFromPayload({
        ok: true, amountMinor: input.amountMinor, monthlySummary: summary, flexibleAfterMinor,
        withinFlexibleBudget: flexibleAfterMinor === null ? null : flexibleAfterMinor >= 0,
      });
    },

    async moneyMatchCharge(authInfo: AuthInfo | undefined, input: MoneyChargeMatchInput) {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        if (!isIsoDate(input.bookingDate)) {
          return {
            ...resultFromPayload({ ok: false, error: { code: "INVALID_ARGUMENT", message: "Choose a valid booking date." } }),
            isError: true,
          };
        }
        const client = createClient(dependencies, authInfo!);
        const actor = createAuthenticatedActor(principal.ownerUserId);
        const [bills, existingCharges] = await Promise.all([
          new SupabaseObligationRepository(client).findPendingByAmount(actor, input.amountMinor),
          new SupabaseMoneyRepository(client).findChargeCandidates(actor, input.amountMinor, input.bookingDate),
        ]);
        const merchant = input.merchant?.trim().toLowerCase();
        const chargeTime = Date.parse(input.bookingDate);
        const candidates = bills.map((bill) => ({
          obligationId: bill.id,
          version: bill.version,
          description: bill.description,
          amountMinor: bill.amountMinor,
          dueDate: bill.dueDate,
          merchantMatches: Boolean(merchant && (
            bill.description.toLowerCase().includes(merchant) || merchant.includes(bill.description.toLowerCase())
          )),
          distanceDays: bill.dueDate ? Math.abs(Date.parse(bill.dueDate) - chargeTime) / 86400000 : null,
        })).sort((a, b) =>
          Number(b.merchantMatches) - Number(a.merchantMatches) ||
          (a.distanceDays ?? Infinity) - (b.distanceDays ?? Infinity),
        );
        const first = candidates[0];
        const second = candidates[1];
        const ambiguous = Boolean(first && second &&
          first.merchantMatches === second.merchantMatches && first.distanceDays === second.distanceDays);
        const complete = candidates.length <= 20;
        return resultFromPayload({
          ok: true, currency: "MAD", candidates: candidates.slice(0, 20), existingCharges, complete,
          suggestedObligationId: existingCharges.length || ambiguous || !complete ? null : first?.obligationId ?? null,
          requiresConfirmation: true,
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    async moneyReconcile(authInfo: AuthInfo | undefined, input: MoneyReconciliationInput) {
      const result = await moneyHandlers.moneyState(authInfo, { mode: "today" });
      if (result.isError) return result;
      const { monthlySummary: summary, period } = result.structuredContent as {
        monthlySummary: MoneyMonthlySummary;
        period: { startDate: string; timezone: string } | null;
      };
      const differenceMinor = summary.currentTotalMinor === null
        ? null
        : input.observedTotalMinor - summary.currentTotalMinor;
      const entries = period && summary.cutoffDate
        ? await moneyHandlers.moneyMovementList(authInfo, {
            from: period.startDate, to: summary.cutoffDate, timezone: period.timezone, limit: input.limit ?? 10,
          })
        : null;
      if (entries?.isError) return entries;
      return resultFromPayload({
        ok: true, currency: "MAD", periodId: summary.periodId, cutoffDate: summary.cutoffDate,
        observedTotalMinor: input.observedTotalMinor, recordedTotalMinor: summary.currentTotalMinor, differenceMinor,
        recentMovements: (entries?.structuredContent as { movements?: unknown[] } | undefined)?.movements ?? [],
        requiresConfirmation: differenceMinor !== null && differenceMinor !== 0,
      });
    },

    async moneyOperationStatus(authInfo: AuthInfo | undefined, input: { operationId: string }) {
      try {
        requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const { data, error } = await (client as unknown as SupabaseClient).rpc("money_mcp_operation_status", {
          p_operation_id: input.operationId,
        });
        if (error || !Array.isArray(data)) throw new Error("Failed to look up Money operation.");
        return resultFromPayload({
          ok: true,
          operationId: input.operationId,
          operations: data,
          batchCanRetryWithSameArguments: data.every((row) =>
            row.tool !== "ega_money_create_expenses" || row.status === "unknown"),
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    // MONEY-10 rollover preview. Read-only: it never closes a day and never
    // creates a successor.
    async moneyRolloverPreview(
      authInfo: AuthInfo | undefined,
      input: { periodId: string },
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyRolloverPreview(authInfo, input.periodId);
    },

    // MONEY-10 historical correction disclosure. Read-only and usable on a
    // tracking successor; `complete=false` is an explicit truncation signal.
    async moneyRolloverVariances(
      authInfo: AuthInfo | undefined,
      input: { periodId: string },
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyRolloverVariances(authInfo, input.periodId);
    },

    // MONEY-04 movement reads. These are deliberately separate tools from the
    // MONEY-02 expense ledger reads so neither surface can silently widen the
    // other's kind filter.
    async moneyMovementList(
      authInfo: AuthInfo | undefined,
      input: McpMoneyMovementListInput,
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyMovementList(authInfo, input ?? {});
    },

    async moneyMovementGet(
      authInfo: AuthInfo | undefined,
      input: { movementId: string },
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyMovementGet(authInfo, input);
    },

    // MONEY-05 plan and counted-coffee reads. The budget plan belongs to the
    // canonical period; the coffee window keeps counted and category totals
    // distinct instead of forcing them equal.
    async moneyBudgetGet(
      authInfo: AuthInfo | undefined,
      input: { periodStartDate: string; periodEndDate: string },
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyBudgetGet(authInfo, input);
    },

    async moneyCoffeeWindow(
      authInfo: AuthInfo | undefined,
      input: {
        localDate: string;
        timezone: string;
        periodStartDate: string;
        periodEndDate: string;
      },
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyCoffeeWindow(authInfo, input);
    },

    async moneyCoffeeVisitList(
      authInfo: AuthInfo | undefined,
      input: { from: string; to: string; limit?: number; offset?: number },
    ): Promise<CallToolResult> {
      return moneyHandlers.moneyCoffeeVisitList(authInfo, input);
    },

    // Money obligation reads (MONEY-06): bills and subscriptions are the same
    // occurrence rows, filtered by kind. Requires the explicit personal_ops.read
    // grant; no profile gains it implicitly.
    async moneyObligationsList(
      authInfo: AuthInfo | undefined,
      input: {
        kind?: string;
        state?: string;
        dueFrom?: string;
        dueTo?: string;
        limit?: number;
      },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const data = await (dependencies.moneyObligationsList ?? defaultMoneyObligationsList)(
          client,
          principal.ownerUserId,
          input ?? {},
        );
        return resultFromPayload({
          ok: true,
          ...((data as Record<string, unknown>) ?? {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    async moneyObligationGet(
      authInfo: AuthInfo | undefined,
      input: { obligationId: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const data = await (dependencies.moneyObligationGet ?? defaultMoneyObligationGet)(
          client,
          principal.ownerUserId,
          input.obligationId,
        );
        return resultFromPayload({
          ok: true,
          ...((data as Record<string, unknown>) ?? {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    async moneyObligationTemplatesList(
      authInfo: AuthInfo | undefined,
      input: { kind?: string; includeArchived?: boolean },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const data = await (dependencies.moneyObligationTemplatesList ?? defaultMoneyObligationTemplatesList)(
          client,
          principal.ownerUserId,
          input ?? {},
        );
        return resultFromPayload({
          ok: true,
          ...((data as Record<string, unknown>) ?? {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },

    async moneyObligationsSummary(
      authInfo: AuthInfo | undefined,
      input: { cutoff: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "personal_ops.read");
        const client = createClient(dependencies, authInfo!);
        const data = await (dependencies.moneyObligationsSummary ?? defaultMoneyObligationsSummary)(
          client,
          principal.ownerUserId,
          input ?? { cutoff: "" },
        );
        return resultFromPayload({
          ok: true,
          ...((data as Record<string, unknown>) ?? {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  };
}

type PersonalOpsSnapshot = {
  date: string;
  timezone: string;
  summary: { trackedTodaySeconds: number; trackedTodayLabel: string };
};

type ExpenseSummaryLike =
  | {
      ok: true;
      data: {
        day: unknown;
        weekToDate: unknown;
        monthToDate: unknown;
        coffee: unknown;
      };
    }
  | { ok: false }
  | null;

/**
 * Compose the owner-resolved time snapshot with the canonical spending
 * summary. An unavailable/failed summary is reported as unavailable — never as
 * zero spending — while the time fields still return.
 */
export function composePersonalOpsSummary(
  snapshot: PersonalOpsSnapshot,
  expenseSummary: ExpenseSummaryLike,
) {
  const spending = expenseSummary?.ok
    ? {
        available: true as const,
        currency: "MAD" as const,
        localDate: snapshot.date,
        timezone: snapshot.timezone,
        note: "Recorded non-deleted expenses in integer MAD centimes; totals exclude deleted rows.",
        day: expenseSummary.data.day,
        weekToDate: expenseSummary.data.weekToDate,
        monthToDate: expenseSummary.data.monthToDate,
        // Coffee is the same-month category projection, beside — not inside —
        // the day/week windows. The name states the period explicitly.
        coffeeMonthToDate: expenseSummary.data.coffee,
      }
    : {
        available: false as const,
        currency: "MAD" as const,
        localDate: snapshot.date,
        timezone: snapshot.timezone,
        reason: "Recorded spending totals are temporarily unavailable.",
      };

  return {
    date: snapshot.date,
    timezone: snapshot.timezone,
    trackedTodaySeconds: snapshot.summary.trackedTodaySeconds,
    trackedTodayLabel: snapshot.summary.trackedTodayLabel,
    spending,
  };
}

export async function defaultPersonalOpsSummary(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  context: { date?: string; timezone?: string },
) {
  // Validate caller-supplied context before the application call: the
  // snapshot use case reports these as a generic failure, which would be
  // misreported as a dependency outage.
  if (context.date !== undefined && !isIsoDate(context.date)) {
    throw new McpInvalidArgumentError(
      "date must be a real calendar date in YYYY-MM-DD form.",
    );
  }
  if (
    context.timezone !== undefined
    && !isValidIANATimeZone(context.timezone)
  ) {
    throw new McpInvalidArgumentError("timezone must be a valid IANA timezone.");
  }

  const { getExpenseSummary, getOperatorSnapshot } = await import("@ega/application");
  const {
    SupabaseExpenseRepository,
    SupabaseTimeContextRepository,
    SupabaseTodayReadPort,
  } = await import("@ega/data-access");
  const result = await getOperatorSnapshot(
    { userId: ownerUserId } as never,
    new SupabaseTodayReadPort(client as never),
    new SupabaseTimeContextRepository(client as never),
    { date: context.date, timezone: context.timezone },
  );
  if (!result.ok) {
    if (result.code === "validation") {
      throw new McpInvalidArgumentError(result.errorMessage);
    }
    throw new Error("Failed to load EGA personal operations summary.");
  }
  const snapshot = result.data as unknown as PersonalOpsSnapshot;

  // Canonical recorded-spending summary over the same owner-resolved date and
  // timezone. Analytics failure is reported as unavailable — never as zero
  // spending — while the time summary still returns.
  const actor = { userId: ownerUserId } as never;
  const expenseSummary = await getExpenseSummary(
    actor,
    new SupabaseExpenseRepository(client as never),
    { localDate: snapshot.date, timezone: snapshot.timezone },
  ).catch(() => null);

  return composePersonalOpsSummary(snapshot, expenseSummary);
}

async function defaultPersonalOpsExpensesList(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  query: { itemLabel?: string; from?: string; to?: string; timezone?: string; limit?: number; offset?: number },
) {
  const { listExpenses, resolveEffectiveTimezone } = await import("@ega/application");
  const { SupabaseExpenseRepository, SupabaseTimeContextRepository } = await import("@ega/data-access");
  const actor = { userId: ownerUserId } as never;

  // Keep the compatibility tool reachable and consistent with the Money page:
  // a dated request without an explicit timezone uses the owner's stored
  // timezone instead of erroring or silently assuming UTC.
  let timezone = query.timezone ?? null;
  if (timezone === null && (query.from !== undefined || query.to !== undefined)) {
    const effective = await resolveEffectiveTimezone(
      actor,
      new SupabaseTimeContextRepository(client as never),
      undefined,
    );
    if (!effective.ok) {
      throw new Error("Failed to resolve the owner timezone.");
    }
    timezone = effective.data.timezone;
  }

  const result = await listExpenses(
    actor,
    new SupabaseExpenseRepository(client as never),
    {
      ...(query.itemLabel !== undefined ? { itemLabel: query.itemLabel } : {}),
      ...(query.from !== undefined ? { from: query.from } : {}),
      ...(query.to !== undefined ? { to: query.to } : {}),
      ...(timezone !== null ? { timezone } : {}),
      limit: String(Math.min(Math.max(query.limit ?? 25, 1), 100)),
      offset: String(Math.max(query.offset ?? 0, 0)),
    },
    { timezone },
  );
  if (!result.ok) {
    if (result.code === "validation") {
      throw new McpInvalidArgumentError(result.errorMessage);
    }
    throw new Error("Failed to list EGA expenses.");
  }
  return { expenses: result.data.expenses, pagination: result.data.pagination };
}

async function defaultPersonalOpsCheckinGet(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  localDate: string,
  timezone: string,
) {
  const { createDailyCheckinService } = await import("@ega/application");
  const { SupabaseDailyCheckinRepository } = await import("@ega/data-access");
  const service = createDailyCheckinService(new SupabaseDailyCheckinRepository(client as never));
  const result = await service.getDailyCheckin({ userId: ownerUserId } as never, localDate, timezone);
  if (!result.ok) {
    if (result.code === "validation") {
      throw new McpInvalidArgumentError(result.errorMessage);
    }
    throw new Error("Failed to load EGA check-in.");
  }
  return { localDate, checkin: result.data };
}

async function defaultMoneyObligationsList(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  query: {
    kind?: string;
    state?: string;
    dueFrom?: string;
    dueTo?: string;
    limit?: number;
  },
) {
  const { listObligations } = await import("@ega/application");
  const { SupabaseObligationRepository } = await import("@ega/data-access");
  const result = await listObligations(
    { userId: ownerUserId } as never,
    new SupabaseObligationRepository(client as never),
    {
      kind: query.kind,
      state: query.state,
      dueFrom: query.dueFrom,
      dueTo: query.dueTo,
      limit: String(Math.min(Math.max(query.limit ?? 25, 1), 100)),
    },
  );
  if (!result.ok) {
    if (result.code === "validation") {
      throw new McpInvalidArgumentError(result.errorMessage);
    }
    throw new Error("Failed to load EGA obligations.");
  }
  return {
    obligations: result.data.occurrences,
    pagination: result.data.pagination,
    count: result.data.occurrences.length,
    currency: "MAD",
    note: "Bills and subscriptions are the same occurrence rows; a pending occurrence has no cash effect.",
  };
}

async function defaultMoneyObligationGet(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  obligationId: string,
) {
  const { getObligation } = await import("@ega/application");
  const { SupabaseObligationRepository } = await import("@ega/data-access");
  const result = await getObligation(
    { userId: ownerUserId } as never,
    new SupabaseObligationRepository(client as never),
    obligationId,
  );
  if (!result.ok) {
    if (result.code === "notFound") {
      throw new McpNotFoundError("Obligation was not found or is no longer available.");
    }
    if (result.code === "validation") {
      throw new McpInvalidArgumentError(result.errorMessage);
    }
    throw new Error("Failed to load EGA obligation.");
  }
  return { obligation: result.data, currency: "MAD" };
}

async function defaultMoneyObligationTemplatesList(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  query: { kind?: string; includeArchived?: boolean },
) {
  const { listObligationTemplates } = await import("@ega/application");
  const { SupabaseObligationRepository } = await import("@ega/data-access");
  const result = await listObligationTemplates(
    { userId: ownerUserId } as never,
    new SupabaseObligationRepository(client as never),
    {
      kind: query.kind,
      includeArchived: query.includeArchived,
    },
  );
  if (!result.ok) {
    if (result.code === "validation") {
      throw new McpInvalidArgumentError(result.errorMessage);
    }
    throw new Error("Failed to load EGA obligation templates.");
  }
  return {
    templates: result.data.templates,
    count: result.data.templates.length,
    note: "Templates supply recurrence and classification defaults; they never post cash.",
  };
}

async function defaultMoneyObligationsSummary(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  query: { cutoff: string },
) {
  const { getObligationSummary } = await import("@ega/application");
  const { SupabaseObligationRepository } = await import("@ega/data-access");
  const result = await getObligationSummary(
    { userId: ownerUserId } as never,
    new SupabaseObligationRepository(client as never),
    { cutoff: query.cutoff },
  );
  if (!result.ok) {
    if (result.code === "validation") {
      throw new McpInvalidArgumentError(result.errorMessage);
    }
    throw new Error("Failed to load EGA obligation totals.");
  }
  return {
    summary: result.data,
    note: "Totals cover complete occurrences at the inclusive cutoff; waived and cancelled hold zero reserve.",
  };
}

const QUICK_NOTE_STATUS_MAP = {
  new: "inbox",
  reviewing: "reviewing",
  converted: "converted",
  archived: "archived",
} as const;

/**
 * Saved Quick Notes are canonical inbox items (`idea_notes`) read through
 * `@ega/application` + `@ega/data-access`, always owner-scoped. Unsaved
 * browser-local drafts are not in this table and stay in the browser until
 * the owner saves them.
 */
export async function defaultListQuickNotes(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  input: McpQuickNotesListInput,
) {
  const limit = input.limit ?? 25;
  const status = input.status ? QUICK_NOTE_STATUS_MAP[input.status] : undefined;
  const result = await listInboxItems(
    createAuthenticatedActor(ownerUserId),
    new SupabaseInboxRepository(client as never),
    {
      view: status ? "all" : "active",
      ...(status ? { status: status as never } : {}),
      ...(input.query?.trim() ? { search: input.query.trim() } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      limit,
    },
  );
  if (!result.ok) {
    throw new Error("Failed to load EGA quick notes.");
  }
  const quickNotes = result.data.slice(0, limit);
  return { quickNotes, count: quickNotes.length };
}
