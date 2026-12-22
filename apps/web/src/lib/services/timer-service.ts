import { createAuthenticatedActor, resolveTimerWorkBlock } from "@ega/application";
import {
  excludeArchivedAncestry,
  loadArchivedAncestorScope,
  SupabaseTodayReadPort,
} from "@ega/data-access";
import { getCurrentUser, getVerifiedUserId } from "@/lib/services/auth-service";
import { createClient } from "@/lib/supabase/server";
import {
  formatDurationLabel,
  getCurrentDayWindow,
  getTaskActiveDayCountMap,
  getTaskEstimateMinutesMap,
  getTaskSessionDurationSeconds,
  getTaskTotalDurationMap,
} from "@/lib/task-session";
import {
  addDaysToIsoDate,
  getCurrentLocalDayWindow,
  getCurrentWeekWindow,
  getLocalDayWindow,
  getLocalWallTimeParts,
  isIsoDate,
  isValidIANATimeZone,
  zonedWallTimeToUtcIso,
} from "@ega/domain/time-context";
import { isTaskCanceledStatus, isTaskCompletedStatus } from "@/lib/task-domain";
import {
  classifyTimerResumeGap,
  buildTimerSessionDaySegments,
  parseDurationMinutes,
  type TimerResumeKind,
} from "@/lib/timer-domain";
import {
  calculateExecutionEvidenceForWindow,
  calculateTotalTrackedSeconds,
} from "@/lib/services/execution-evidence-service";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

type OpenSession = {
  id: string;
  task_id: string;
  started_at: string;
};

export type TimerSessionTimestampUpdateInput = {
  sessionId: string;
  startedAt: string;
  endedAt: string;
};

type TimerSessionTimestampUpdateValidationResult =
  | {
      errorMessage: string;
      data: null;
    }
  | {
      errorMessage: null;
      data: {
        sessionId: string;
        startedAtIso: string;
        endedAtIso: string;
        durationSeconds: number;
      };
    };

export type ActiveTimerSession = {
  sessionId: string;
  taskId: string;
  startedAt: string;
  elapsedLabel: string;
  taskTitle: string;
  taskStatus: string;
  taskPriority: string;
  projectName: string;
  projectSlug: string | null;
  goalTitle: string | null;
};

export type TimerSummary = {
  trackedTodaySeconds: number;
  trackedTodayLabel: string;
  trackedTotalSeconds: number;
  trackedTotalLabel: string;
  sessionsTodayCount: number;
  longestSessionSeconds: number | null;
  longestSessionLabel: string | null;
  longestSessionTaskTitle: string | null;
};

type TimerAggregateSessionRow = {
  task_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  tasks?: {
    title?: string | null;
  } | null;
};

export type TimerWorkspaceData = {
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    projects: { name: string; slug: string } | null;
  }>;
  openSessions: Array<{
    id: string;
    task_id: string;
    started_at: string;
    tasks: {
      id: string;
      title: string;
      description: string | null;
      status: string;
      priority: string;
      goals: { title: string } | null;
      projects: { name: string; slug: string } | null;
    } | null;
  }>;
  sessionHistory: Array<{
    id: string;
    taskId: string;
    taskTitle: string;
    projectName: string;
    startedAt: string;
    endedAt: string | null;
    durationSeconds: number;
  }>;
  /** Canonical local-day window used for tracked-today (DST-safe). */
  todayWindow: { startIso: string; endIso: string };
  /**
   * Sessions overlapping the owner-local day, including any running session.
   * Independent of the Timer page's history/project filters so untracked-gap
   * calculations always see the whole day.
   */
  todaySessions: Array<{ startedAt: string; endedAt: string | null }>;
  todayTaskBreakdown: Array<{
    taskId: string;
    taskTitle: string;
    durationSeconds: number;
  }>;
  todayTotalDurationSeconds: number;
  /** Server-side tracked seconds for the current local week (week start → now). */
  weekTotalSeconds: number;
  /** Mean tracked seconds per local day across the last 7 local days (today + 6 prior). */
  sevenDayAvgSeconds: number;
  taskTotalDurations: Record<string, number>;
  /** Distinct owner-local days with tracked time, for the active/focus tasks. */
  taskActiveDayCounts: Record<string, number>;
  /** Positive `tasks.estimate_minutes`, for the active/focus tasks. */
  taskEstimates: Record<string, number>;
};

type SessionConflictResolution = {
  canonicalSessionId: string;
  sessionsToClose: Array<{
    id: string;
    endedAtIso: string;
    durationSeconds: number;
  }>;
};

function toMs(value: string) {
  return new Date(value).getTime();
}

function getSafeDurationSeconds(startedAtIso: string, endedAtIso: string) {
  return Math.max(0, Math.floor((toMs(endedAtIso) - toMs(startedAtIso)) / 1000));
}

function parseTimestampWithTimezone(value: string, label: "Start" | "End") {
  const normalizedValue = value.trim();

  if (!normalizedValue) {
    return {
      errorMessage: `${label} timestamp is required.`,
      isoValue: null,
    };
  }

  if (
    !/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalizedValue) ||
    Number.isNaN(Date.parse(normalizedValue))
  ) {
    return {
      errorMessage: `${label} timestamp must be a valid ISO value with timezone, for example 2026-04-21T10:15:00Z.`,
      isoValue: null,
    };
  }

  return {
    errorMessage: null,
    isoValue: new Date(normalizedValue).toISOString(),
  };
}

export function validateTimerSessionTimestampUpdateInput(
  input: TimerSessionTimestampUpdateInput,
): TimerSessionTimestampUpdateValidationResult {
  const sessionId = input.sessionId.trim();
  if (!sessionId) {
    return {
      errorMessage: "Session update request is invalid.",
      data: null,
    };
  }

  const startedAtResult = parseTimestampWithTimezone(input.startedAt, "Start");
  if (startedAtResult.errorMessage || !startedAtResult.isoValue) {
    return {
      errorMessage: startedAtResult.errorMessage ?? "Start timestamp is invalid.",
      data: null,
    };
  }

  const endedAtResult = parseTimestampWithTimezone(input.endedAt, "End");
  if (endedAtResult.errorMessage || !endedAtResult.isoValue) {
    return {
      errorMessage: endedAtResult.errorMessage ?? "End timestamp is invalid.",
      data: null,
    };
  }

  const startedAtMs = toMs(startedAtResult.isoValue);
  const endedAtMs = toMs(endedAtResult.isoValue);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) {
    return {
      errorMessage: "Session timestamps are invalid.",
      data: null,
    };
  }

  if (endedAtMs < startedAtMs) {
    return {
      errorMessage: "End timestamp must be after the start timestamp.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: {
      sessionId,
      startedAtIso: startedAtResult.isoValue,
      endedAtIso: endedAtResult.isoValue,
      durationSeconds: getSafeDurationSeconds(
        startedAtResult.isoValue,
        endedAtResult.isoValue,
      ),
    },
  };
}

export type ManualTimerSessionInput = {
  taskId: string;
  /** Owner-local calendar date, YYYY-MM-DD. */
  date: string;
  mode: string;
  /** HH:MM owner-local wall time, used by `mode: "times"`. */
  startTime?: string;
  endTime?: string;
  /** Shorthand duration such as `45m` or `1h 30m`, used by `mode: "duration"`. */
  duration?: string;
};

type ManualTimerSessionValidationResult =
  | {
      errorMessage: string;
      data: null;
    }
  | {
      errorMessage: null;
      data: {
        taskId: string;
        startedAtIso: string;
        endedAtIso: string;
        durationSeconds: number;
      };
    };

/**
 * A minute-precision wall time can legitimately round a few seconds past the
 * request clock. Anything later than this is a future session, not rounding.
 */
export const MANUAL_SESSION_FUTURE_TOLERANCE_SECONDS = 2 * 60;

/**
 * Upper bound on a single retroactive block. Duration mode may reach back
 * across local midnight, which means one request can now write one row per
 * day; this keeps an untrusted duration from turning into an unbounded insert.
 */
export const MANUAL_SESSION_MAX_SPAN_DAYS = 31;

function parseWallTimeInTimezone(args: {
  date: string;
  time: string;
  timezone: string;
  label: "Start" | "End";
}) {
  const normalizedTime = args.time.trim();
  if (!/^\d{2}:\d{2}$/.test(normalizedTime)) {
    return {
      errorMessage: `${args.label} time must be a valid HH:MM value.`,
      isoValue: null,
    };
  }

  try {
    return {
      errorMessage: null,
      isoValue: zonedWallTimeToUtcIso({
        timezone: args.timezone,
        date: args.date,
        time: normalizedTime,
      }),
    };
  } catch {
    return {
      errorMessage: `${args.label} time is not valid on the selected date.`,
      isoValue: null,
    };
  }
}

/**
 * Validate a retroactive manual session before it is persisted.
 *
 * Wall times are owner-local and converted with the canonical Time Context
 * primitive; the client never supplies a UTC instant or a duration. Shorthand
 * duration mode anchors the end at the current local clock time on the chosen
 * date and derives the start, then checks the result ends inside that local
 * day. A duration that reaches back across local midnight is allowed because
 * persistence splits it into per-day rows; explicit start/end times stay
 * inside the selected date.
 */
export function validateManualTimerSessionInput(
  input: ManualTimerSessionInput,
  options: { timezone: string; nowIso?: string },
): ManualTimerSessionValidationResult {
  const taskId = input.taskId.trim();
  if (!taskId) {
    return { errorMessage: "Select a task before logging a session.", data: null };
  }

  const date = input.date.trim();
  if (!isIsoDate(date)) {
    return { errorMessage: "Choose a valid date.", data: null };
  }

  const mode = input.mode.trim();
  if (mode !== "times" && mode !== "duration") {
    return {
      errorMessage: "Choose whether to enter start and end times or a duration.",
      data: null,
    };
  }

  const timezone = options.timezone.trim();
  if (!isValidIANATimeZone(timezone)) {
    return { errorMessage: "Your timezone is unavailable right now.", data: null };
  }

  const nowMs = Date.parse(options.nowIso ?? new Date().toISOString());
  if (!Number.isFinite(nowMs)) {
    return { errorMessage: "Unable to log this session right now.", data: null };
  }

  const dayWindow = getLocalDayWindow(timezone, date);
  const dayStartMs = Date.parse(dayWindow.startUtcIso);
  const dayEndMs = Date.parse(dayWindow.endUtcIso);

  let startedAtIso: string;
  let endedAtIso: string;

  if (mode === "times") {
    const startTime = String(input.startTime ?? "").trim();
    const endTime = String(input.endTime ?? "").trim();
    if (!startTime || !endTime) {
      return {
        errorMessage: "Start time and end time are required.",
        data: null,
      };
    }

    const startedAtResult = parseWallTimeInTimezone({
      date,
      time: startTime,
      timezone,
      label: "Start",
    });
    if (startedAtResult.errorMessage || !startedAtResult.isoValue) {
      return {
        errorMessage: startedAtResult.errorMessage ?? "Start time is invalid.",
        data: null,
      };
    }

    const endedAtResult = parseWallTimeInTimezone({
      date,
      time: endTime,
      timezone,
      label: "End",
    });
    if (endedAtResult.errorMessage || !endedAtResult.isoValue) {
      return {
        errorMessage: endedAtResult.errorMessage ?? "End time is invalid.",
        data: null,
      };
    }

    startedAtIso = startedAtResult.isoValue;
    endedAtIso = endedAtResult.isoValue;
  } else {
    const durationMinutes = parseDurationMinutes(input.duration);
    if (durationMinutes === null || durationMinutes <= 0) {
      return {
        errorMessage: "Enter a duration such as 45m, 1h 30m, or 90m.",
        data: null,
      };
    }

    const localNow = getLocalWallTimeParts(new Date(nowMs).toISOString(), timezone);
    if (!localNow) {
      return { errorMessage: "Unable to resolve the current local time.", data: null };
    }

    const endedAtResult = parseWallTimeInTimezone({
      date,
      time: localNow.time,
      timezone,
      label: "End",
    });
    if (endedAtResult.errorMessage || !endedAtResult.isoValue) {
      return {
        errorMessage:
          "The current time does not exist on the selected date. Enter start and end times instead.",
        data: null,
      };
    }

    endedAtIso = endedAtResult.isoValue;
    startedAtIso = new Date(
      Date.parse(endedAtIso) - durationMinutes * 60 * 1000,
    ).toISOString();
  }

  const startedAtMs = Date.parse(startedAtIso);
  const endedAtMs = Date.parse(endedAtIso);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) {
    return { errorMessage: "Session times are invalid.", data: null };
  }

  if (endedAtMs <= startedAtMs) {
    return {
      errorMessage: "End time must be after the start time.",
      data: null,
    };
  }

  if (endedAtMs > nowMs + MANUAL_SESSION_FUTURE_TOLERANCE_SECONDS * 1000) {
    return { errorMessage: "End time cannot be in the future.", data: null };
  }

  if (
    mode === "duration" &&
    endedAtMs - startedAtMs > MANUAL_SESSION_MAX_SPAN_DAYS * 24 * 60 * 60 * 1000
  ) {
    return {
      errorMessage: `Sessions can span at most ${MANUAL_SESSION_MAX_SPAN_DAYS} days.`,
      data: null,
    };
  }

  if (mode === "times") {
    // Explicit start/end times are entered for one calendar date; a manual
    // session that crosses midnight is logged by choosing the earlier date's
    // start and letting the duration mode (or a live session) span the day.
    if (startedAtMs < dayStartMs || endedAtMs > dayEndMs) {
      return {
        errorMessage: "Session must stay within the selected date.",
        data: null,
      };
    }
  } else if (endedAtMs > dayEndMs) {
    return {
      errorMessage: "Session must end within the selected date.",
      data: null,
    };
  }
  // Duration mode may reach back across local midnight (or several days); the
  // persistence step splits it into one row per owner-local day.

  return {
    errorMessage: null,
    data: {
      taskId,
      startedAtIso,
      endedAtIso,
      durationSeconds: Math.floor((endedAtMs - startedAtMs) / 1000),
    },
  };
}

/**
 * Persist a retroactive completed session.
 *
 * Every row is inserted with `ended_at`, so it cannot collide with the partial
 * unique index that allows one *open* session per owner: logging past work is
 * allowed while a live timer keeps running. A session that crosses one or more
 * owner-local midnights is written as one completed row per local day by the
 * same split primitive the live stop path uses, so the two entry points can
 * never disagree about what a "day" of tracked time is.
 */
export async function createManualSession(
  input: ManualTimerSessionInput,
  options: {
    timezone: string;
    supabase?: SupabaseServerClient;
    nowIso?: string;
  },
) {
  const validationResult = validateManualTimerSessionInput(input, {
    timezone: options.timezone,
    nowIso: options.nowIso,
  });
  if (validationResult.errorMessage || !validationResult.data) {
    return {
      errorMessage:
        validationResult.errorMessage ?? "Session request is invalid.",
    };
  }

  const supabase = await resolveSupabaseClient(options.supabase);

  // Fail closed: an unverified identity must not insert a session, even when
  // the request-scoped client would be filtered by RLS. Verification stays
  // explicit; the helper only memoizes it within this request.
  const ownerUserId = await getVerifiedUserId({ supabase });
  if (!ownerUserId) {
    return {
      errorMessage: "Your session expired. Sign in again to log a session.",
    };
  }

  const { data: task, error: taskError } = await supabase
    .from("tasks")
    .select("id, status, archived_at")
    .eq("id", validationResult.data.taskId)
    .maybeSingle();

  if (taskError) {
    return { errorMessage: "Unable to load task before logging the session." };
  }

  if (!task) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  if (task.archived_at) {
    return { errorMessage: "Archived tasks cannot receive logged sessions." };
  }

  if (isTaskCompletedStatus(task.status)) {
    return { errorMessage: "Completed tasks cannot receive logged sessions." };
  }

  if (isTaskCanceledStatus(task.status)) {
    return { errorMessage: "Canceled tasks cannot receive logged sessions." };
  }

  // Review is allowed here: the session is retroactive evidence of work that
  // already happened, unlike starting a live timer from a task awaiting review.
  const segments = buildTimerSessionDaySegments({
    startedAtIso: validationResult.data.startedAtIso,
    endedAtIso: validationResult.data.endedAtIso,
    timezone: options.timezone,
  });
  const rowsToInsert =
    segments.length > 0
      ? segments.map((segment) => ({
          owner_user_id: ownerUserId,
          task_id: validationResult.data.taskId,
          started_at: segment.startedAtIso,
          ended_at: segment.endedAtIso,
          // Always server-derived; a client-supplied duration is never accepted.
          duration_seconds: segment.durationSeconds,
        }))
      : [
          {
            owner_user_id: ownerUserId,
            task_id: validationResult.data.taskId,
            started_at: validationResult.data.startedAtIso,
            ended_at: validationResult.data.endedAtIso,
            duration_seconds: validationResult.data.durationSeconds,
          },
        ];

  // One statement: a multi-day session is persisted atomically or not at all.
  const { error: insertError } = await supabase.from("task_sessions").insert(rowsToInsert);

  if (insertError) {
    return { errorMessage: "Unable to log this session right now." };
  }

  return { errorMessage: null };
}

function resolveSessionConflict(openSessions: OpenSession[], nowIso: string): SessionConflictResolution | null {
  if (openSessions.length <= 1) {
    return null;
  }

  const sorted = [...openSessions].sort(
    (left, right) =>
      toMs(right.started_at) - toMs(left.started_at) || right.id.localeCompare(left.id),
  );

  const canonical = sorted[0];
  const canonicalStartedMs = toMs(canonical.started_at);
  const nowMs = toMs(nowIso);
  const closeAtIso =
    Number.isFinite(canonicalStartedMs) && canonicalStartedMs <= nowMs
      ? canonical.started_at
      : nowIso;

  return {
    canonicalSessionId: canonical.id,
    sessionsToClose: sorted.slice(1).map((session) => ({
      id: session.id,
      endedAtIso: closeAtIso,
      durationSeconds: getSafeDurationSeconds(session.started_at, closeAtIso),
    })),
  };
}

async function resolveSupabaseClient(supabase?: SupabaseServerClient) {
  if (supabase) {
    return supabase;
  }

  return createClient();
}

async function finalizeOpenSessionById(args: {
  supabase: SupabaseServerClient;
  sessionId: string;
  startedAtIso: string;
  endedAtIso: string;
  /**
   * Exact-id stop passes the verified owner so the write cannot finalize a
   * foreign row if a transport-level RLS policy were ever missing. Bulk
   * task-stop/conflict resolution leave this undefined to preserve their
   * existing owner-scoped-by-RLS semantics.
   */
  ownerUserId?: string;
}) {
  const durationSeconds = getSafeDurationSeconds(args.startedAtIso, args.endedAtIso);

  const baseUpdate = args.supabase
    .from("task_sessions")
    .update({
      ended_at: args.endedAtIso,
      duration_seconds: durationSeconds,
      updated_at: args.endedAtIso,
    })
    .eq("id", args.sessionId);
  const ownedUpdate = args.ownerUserId
    ? baseUpdate.eq("owner_user_id", args.ownerUserId)
    : baseUpdate;

  const { data, error } = await ownedUpdate
    .is("ended_at", null)
    .select("id")
    .maybeSingle();

  if (error) {
    return { errorMessage: "Unable to stop timer right now.", finalized: false };
  }

  return {
    errorMessage: null,
    finalized: Boolean(data),
    durationSeconds,
  };
}

function mapToActiveTimerSession(
  session: {
    id: string;
    task_id: string;
    started_at: string;
    ended_at: string | null;
    duration_seconds: number | null;
    tasks: {
      title: string;
      status: string;
      priority: string;
      goals: { title: string } | null;
      projects: { name: string; slug: string } | null;
    } | null;
  },
  nowIso: string,
): ActiveTimerSession {
  return {
    sessionId: session.id,
    taskId: session.task_id,
    startedAt: session.started_at,
    elapsedLabel: formatDurationLabel(getTaskSessionDurationSeconds(session, nowIso)),
    taskTitle: session.tasks?.title ?? "Untitled task",
    taskStatus: session.tasks?.status ?? "todo",
    taskPriority: session.tasks?.priority ?? "medium",
    projectName: session.tasks?.projects?.name ?? "Unknown project",
    projectSlug: session.tasks?.projects?.slug ?? null,
    goalTitle: session.tasks?.goals?.title ?? null,
  };
}

export function calculateTimerAggregates(
  sessions: TimerAggregateSessionRow[],
  options?: {
    nowIso?: string;
    todayWindow?: { startIso: string; endIso: string };
    timezone?: string;
  },
) {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const todayWindow =
    options?.todayWindow ?? getCurrentDayWindow(new Date(nowIso), options?.timezone);
  const todayEvidence = calculateExecutionEvidenceForWindow(sessions, todayWindow, {
    nowIso,
  });
  const todayTaskBreakdown = todayEvidence.taskTimeBuckets
    .map((bucket) => ({
      taskId: bucket.id,
      taskTitle: bucket.label,
      durationSeconds: bucket.trackedSeconds,
    }))
    .sort((left, right) => right.durationSeconds - left.durationSeconds);

  const trackedTotalSeconds = calculateTotalTrackedSeconds(sessions, nowIso);

  const longestSession = sessions.reduce<{
    duration: number;
    title: string | null;
  } | null>((currentLongest, session) => {
    const duration = getTaskSessionDurationSeconds(session, nowIso);
    if (!currentLongest || duration > currentLongest.duration) {
      return {
        duration,
        title: session.tasks?.title ?? "Untitled task",
      };
    }
    return currentLongest;
  }, null);

  return {
    todayTaskBreakdown,
    todayTotalDurationSeconds: todayEvidence.totalTrackedSeconds,
    trackedTotalSeconds,
    trackedTodaySeconds: todayEvidence.totalTrackedSeconds,
    sessionsTodayCount: todayEvidence.sessionCount,
    longestSessionSeconds: longestSession?.duration ?? null,
    longestSessionTaskTitle: longestSession?.title ?? null,
  };
}

export async function getOpenTimerSessions(options?: {
  supabase?: SupabaseServerClient;
  limit?: number;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  let query = supabase
    .from("task_sessions")
    .select("id, task_id, started_at")
    .is("ended_at", null)
    .order("started_at", { ascending: false });

  if (typeof options?.limit === "number") {
    query = query.limit(options.limit);
  }

  const { data, error } = await query;

  if (error) {
    return { data: null, errorMessage: "Unable to load open timer sessions." };
  }

  return { data: data ?? [], errorMessage: null };
}

export type StartTimerOutcome = "started" | "switched" | "already_active";

/** Backdated starts offered by the web start form ("Started earlier"). */
export const STARTED_EARLIER_OFFSET_MINUTES = [0, 15, 30, 60] as const;
export type StartedEarlierOffsetMinutes =
  (typeof STARTED_EARLIER_OFFSET_MINUTES)[number];

export const INVALID_STARTED_EARLIER_MESSAGE =
  "Started earlier must be 0, 15, 30, or 60 minutes.";
export const OVERLAPPING_START_TIME_MESSAGE =
  "This start time overlaps an existing session. Choose a different start time.";

/** Parse the form allowlist, defaulting an omitted value to "now" (0). */
export function parseStartedEarlierOffsetMinutes(
  value: unknown,
): StartedEarlierOffsetMinutes | null {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string" && value.trim() === "") return 0;
  const raw =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (raw === 0 || raw === 15 || raw === 30 || raw === 60) return raw;
  return null;
}

/**
 * Start a focus session for a task.
 *
 * `switchFromActive` opts into the one-click switch used by the ▶ controls:
 * the current owner session is finalized (guarded by `ended_at IS NULL`) and
 * the new session is inserted afterwards. The default path is unchanged so
 * every other caller keeps the explicit "stop it first" contract.
 *
 * Pause/resume is the existing stop → start flow. The stop flow already
 * finalizes the previous interval at its pause timestamp, so the only rule
 * this function must uphold is that the next interval begins at `now`:
 * it never backdates `started_at` to the previous pause. `classifyTimerResumeGap`
 * distinguishes a clean same-day pause (<60 min) from a fresh start after a
 * longer or overnight gap; both write the same non-overlapping boundary.
 *
 * `startedAtOffsetMinutes` opts into a short backdated start (15/30/60 min
 * ago). It is validated here as well as at the action boundary, computes the
 * start from the server clock, and refuses to overlap an existing owner session
 * before any active interval is finalized or a new row is inserted.
 */
export async function startTimerForTask(
  taskId: string,
  options?: {
    supabase?: SupabaseServerClient;
    nowIso?: string;
    switchFromActive?: boolean;
    workBlockId?: string;
    /** Owner timezone for the same-local-day resume decision. */
    timezone?: string;
    /** Backdated start offset in minutes: 0 | 15 | 30 | 60 (default 0). */
    startedAtOffsetMinutes?: number;
  },
) {
  const normalizedTaskId = taskId.trim();
  if (!normalizedTaskId) {
    return { errorMessage: "Select a task before starting the timer." };
  }

  const startedAtOffsetMinutes = options?.startedAtOffsetMinutes ?? 0;
  if (
    startedAtOffsetMinutes !== 0 &&
    startedAtOffsetMinutes !== 15 &&
    startedAtOffsetMinutes !== 30 &&
    startedAtOffsetMinutes !== 60
  ) {
    return { errorMessage: INVALID_STARTED_EARLIER_MESSAGE };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const { data: openSessions, errorMessage } = await getOpenTimerSessions({
    supabase,
    limit: 2,
  });

  if (errorMessage || !openSessions) {
    return { errorMessage: "Unable to verify active timer sessions." };
  }

  if (openSessions.length > 1) {
    return {
      errorMessage:
        "Multiple open sessions detected. Resolve the conflict before starting a new timer.",
    };
  }

  const activeSession = openSessions[0] ?? null;
  if (activeSession && !options?.switchFromActive) {
    return { errorMessage: "A timer is already running. Stop it first." };
  }

  const { data: task, error: taskError } = await supabase
    .from("tasks")
    .select("id, status, archived_at")
    .eq("id", normalizedTaskId)
    .maybeSingle();

  if (taskError) {
    return { errorMessage: "Unable to load task before starting the timer." };
  }

  if (!task) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  if (task.archived_at) {
    return { errorMessage: "Archived tasks cannot start timers." };
  }

  if (isTaskCompletedStatus(task.status)) {
    return { errorMessage: "Completed tasks cannot start timers." };
  }

  if (isTaskCanceledStatus(task.status)) {
    return { errorMessage: "Canceled tasks cannot start timers." };
  }

  // Review means the work is with the owner for validation, not in execution.
  // Returning to in-progress is an explicit decision, so a timer cannot start
  // from review by accident.
  if (task.status === "review") {
    return { errorMessage: "Move this task to In progress before starting a timer." };
  }

  if (activeSession && activeSession.task_id === normalizedTaskId) {
    // Restarting the same task would discard its current interval. The task is
    // already being tracked, so the switch is a deliberate no-op.
    return { errorMessage: null, outcome: "already_active" as const };
  }

  const serverNowIso = options?.nowIso ?? new Date().toISOString();
  const serverNowMs = Date.parse(serverNowIso);
  if (startedAtOffsetMinutes > 0 && !Number.isFinite(serverNowMs)) {
    return { errorMessage: "Unable to start timer right now." };
  }
  const startedAtIso =
    startedAtOffsetMinutes === 0
      ? serverNowIso
      : new Date(serverNowMs - startedAtOffsetMinutes * 60_000).toISOString();

  if (startedAtOffsetMinutes > 0) {
    // A backdated open interval runs from `startedAt` through `serverNow`, so
    // any existing owner session overlapping that span conflicts with it. An
    // active session is also an overlap because switches finalize at `now`.
    if (activeSession) {
      return { errorMessage: OVERLAPPING_START_TIME_MESSAGE };
    }
    const { data: overlappingSession, error: overlapError } = await supabase
      .from("task_sessions")
      .select("id")
      .not("ended_at", "is", null)
      .gt("ended_at", startedAtIso)
      .lt("started_at", serverNowIso)
      .limit(1)
      .maybeSingle();
    if (overlapError) {
      return { errorMessage: "Unable to verify existing sessions for this start time." };
    }
    if (overlappingSession) {
      return { errorMessage: OVERLAPPING_START_TIME_MESSAGE };
    }
  }

  let datedBlockId: string | undefined;
  if (options?.workBlockId) {
    const verifiedUser = await getCurrentUser({ supabase });
    if (!verifiedUser || !options.timezone) return { errorMessage: "Unable to verify the work block." };
    const timezone = options.timezone;
    const date = getCurrentLocalDayWindow(timezone, new Date(startedAtIso)).date;
    const block = await resolveTimerWorkBlock(createAuthenticatedActor(verifiedUser.id), new SupabaseTodayReadPort(supabase), {
      blockId: options.workBlockId, date, timezone,
    });
    if (!block.ok) return { errorMessage: block.errorMessage };
    datedBlockId = block.data.id;
  }

  // Read the task's last finalized interval only to classify the gap for the
  // resume message and to make the no-backdating rule explicit. A missing or
  // unreadable row cannot block a start: the insert below still uses `now`.
  const { data: previousSession } = await supabase
    .from("task_sessions")
    .select("ended_at")
    .eq("task_id", normalizedTaskId)
    .not("ended_at", "is", null)
    .order("ended_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const resumeKind: TimerResumeKind = classifyTimerResumeGap({
    nowIso: startedAtIso,
    previousEndedAtIso: previousSession?.ended_at,
    timezone: options?.timezone,
  });

  if (activeSession) {
    // Finalize before inserting: the partial unique index allows one open
    // session per owner, so the insert can only succeed once the old interval
    // has a durable end. `.is("ended_at", null)` makes a concurrent finalize
    // lose instead of overwriting the recorded duration.
    const finalizeResult = await finalizeOpenSessionById({
      supabase,
      sessionId: activeSession.id,
      startedAtIso: activeSession.started_at,
      endedAtIso: startedAtIso,
    });

    if (finalizeResult.errorMessage) {
      return { errorMessage: finalizeResult.errorMessage };
    }
  }

  const { error: insertError } = await supabase.from("task_sessions").insert({
    task_id: normalizedTaskId,
    started_at: startedAtIso,
    ...(datedBlockId ? { work_block_id: datedBlockId } : {}),
  });

  if (insertError) {
    if (insertError.code === "23505") {
      // The partial unique index task_sessions_owner_open_unique rejected a
      // concurrent start for this owner; surface the same domain message as
      // the pre-check above.
      return { errorMessage: "A timer is already running. Stop it first." };
    }
    return { errorMessage: "Unable to start timer right now." };
  }

  return {
    errorMessage: null,
    outcome: activeSession ? ("switched" as const) : ("started" as const),
    resumeKind,
  };
}

export type TimerStopOutcome = "stopped" | "already_stopped";

export type StopTimerSessionResult = {
  errorMessage: string | null;
  stoppedTaskId: string | null;
  /**
   * Exact row that was finalized (or already ended). The stop outcome prompt
   * uses it to attach an optional handoff note to that session only.
   */
  stoppedSessionId: string | null;
  outcome: TimerStopOutcome | null;
};

async function findTimerSessionById(args: {
  supabase: SupabaseServerClient;
  sessionId: string;
  ownerUserId: string;
}) {
  return args.supabase
    .from("task_sessions")
    .select("id, task_id, started_at, ended_at, duration_seconds, work_block_id")
    .eq("id", args.sessionId)
    .eq("owner_user_id", args.ownerUserId)
    .maybeSingle();
}

export async function stopTimerSession(
  options?: {
    sessionId?: string;
    supabase?: SupabaseServerClient;
    nowIso?: string;
    /** Owner timezone for the midnight split; UTC only when none is stored. */
    timezone?: string;
  },
): Promise<StopTimerSessionResult> {
  const sessionId = options?.sessionId?.trim();
  if (!sessionId) {
    return {
      errorMessage: "A timer session id is required to stop the timer.",
      stoppedTaskId: null,
      stoppedSessionId: null,
      outcome: null,
    };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);

  // Fail closed: an unverified identity must not read or write session state,
  // even if the request-scoped client would be filtered by RLS.
  const ownerUserId = await getVerifiedUserId({ supabase });
  if (!ownerUserId) {
    return {
      errorMessage: "Your session expired. Sign in again to stop the timer.",
      stoppedTaskId: null,
      stoppedSessionId: null,
      outcome: null,
    };
  }

  const { data: session, error } = await findTimerSessionById({
    supabase,
    sessionId,
    ownerUserId,
  });

  if (error) {
    return {
      errorMessage: "Unable to load the timer session.",
      stoppedTaskId: null,
      stoppedSessionId: null,
      outcome: null,
    };
  }

  if (!session) {
    return {
      errorMessage: "No running timer session matches this request.",
      stoppedTaskId: null,
      stoppedSessionId: null,
      outcome: null,
    };
  }

  if (session.ended_at) {
    // Idempotent acknowledgement: another device/PWA already stopped exactly
    // this session. Never re-write ended_at or re-extend duration.
    return {
      errorMessage: null,
      stoppedTaskId: session.task_id,
      stoppedSessionId: session.id,
      outcome: "already_stopped",
    };
  }

  const endedAtIso = options?.nowIso ?? new Date().toISOString();

  // A committed stop never leaves one row spanning local midnight: the first
  // day stays on the open row and every later day becomes a completed row.
  // The trailing rows are inserted first (one statement, all-or-nothing) while
  // the session is still open, then the open row is fenced and finalized. A
  // failed insert leaves the live session untouched; a lost finalize race
  // deletes the trailing rows again, so a concurrent stop stays idempotent.
  const segments = buildTimerSessionDaySegments({
    startedAtIso: session.started_at,
    endedAtIso,
    timezone: options?.timezone,
  });
  // PostgreSQL finalizes and splits attributed sessions atomically for every writer.
  const trailingSegments = session.work_block_id ? [] : segments.slice(1);

  if (trailingSegments.length > 0) {
    const { data: insertedRows, error: insertError } = await supabase
      .from("task_sessions")
      .insert(
        trailingSegments.map((segment) => ({
          owner_user_id: ownerUserId,
          task_id: session.task_id,
          started_at: segment.startedAtIso,
          ended_at: segment.endedAtIso,
          duration_seconds: segment.durationSeconds,
        })),
      )
      .select("id, started_at");

    if (insertError || !insertedRows || insertedRows.length !== trailingSegments.length) {
      return {
        errorMessage:
          "Unable to split this session across midnight right now. The timer is still running.",
        stoppedTaskId: null,
        stoppedSessionId: null,
        outcome: null,
      };
    }

    const insertedIds = insertedRows.map((row) => row.id);
    const finalizeResult = await finalizeOpenSessionById({
      supabase,
      sessionId: session.id,
      startedAtIso: session.started_at,
      endedAtIso: segments[0].endedAtIso,
      ownerUserId,
    });

    if (finalizeResult.errorMessage || !finalizeResult.finalized) {
      // Roll the trailing days back: without the first day finalized the stop
      // did not happen, and a half-recorded span would double-count on retry.
      const { error: rollbackError } = await supabase
        .from("task_sessions")
        .delete()
        .in("id", insertedIds)
        .eq("owner_user_id", ownerUserId);
      if (rollbackError) {
        return {
          errorMessage:
            "Unable to stop this session cleanly. Refresh the timer before trying again.",
          stoppedTaskId: null,
          stoppedSessionId: null,
          outcome: null,
        };
      }

      if (finalizeResult.errorMessage) {
        return {
          errorMessage: "Unable to stop timer right now.",
          stoppedTaskId: null,
          stoppedSessionId: null,
          outcome: null,
        };
      }

      const { data: reread, error: rereadError } = await findTimerSessionById({
        supabase,
        sessionId,
        ownerUserId,
      });
      if (rereadError) {
        return {
          errorMessage: "Unable to load the timer session.",
          stoppedTaskId: null,
          stoppedSessionId: null,
          outcome: null,
        };
      }
      if (reread?.ended_at) {
        return {
          errorMessage: null,
          stoppedTaskId: reread.task_id,
          stoppedSessionId: reread.id,
          outcome: "already_stopped",
        };
      }
      return {
        errorMessage: "That timer session is no longer running.",
        stoppedTaskId: null,
        stoppedSessionId: null,
        outcome: null,
      };
    }

    return {
      errorMessage: null,
      stoppedTaskId: session.task_id,
      // The last segment carries the true end instant, so handoff notes attach
      // to the row an owner would inspect as "this stop". Bulk-insert row order
      // is not guaranteed, so pick the latest start explicitly.
      stoppedSessionId:
        insertedRows.reduce((latest, row) =>
          Date.parse(row.started_at) > Date.parse(latest.started_at) ? row : latest,
        ).id ?? session.id,
      outcome: "stopped",
    };
  }

  const finalizeResult = await finalizeOpenSessionById({
    supabase,
    sessionId: session.id,
    startedAtIso: session.started_at,
    endedAtIso,
    ownerUserId,
  });

  if (finalizeResult.errorMessage) {
    return {
      errorMessage: finalizeResult.errorMessage,
      stoppedTaskId: null,
      stoppedSessionId: null,
      outcome: null,
    };
  }

  if (!finalizeResult.finalized) {
    const { data: reread, error: rereadError } = await findTimerSessionById({
      supabase,
      sessionId,
      ownerUserId,
    });
    if (rereadError) {
      return {
        errorMessage: "Unable to load the timer session.",
        stoppedTaskId: null,
        stoppedSessionId: null,
        outcome: null,
      };
    }
    if (reread?.ended_at) {
      return {
        errorMessage: null,
        stoppedTaskId: reread.task_id,
        stoppedSessionId: reread.id,
        outcome: "already_stopped",
      };
    }
    return {
      errorMessage: "That timer session is no longer running.",
      stoppedTaskId: null,
      stoppedSessionId: null,
      outcome: null,
    };
  }

  return {
    errorMessage: null,
    stoppedTaskId: session.task_id,
    stoppedSessionId: session.id,
    outcome: "stopped",
  };
}

export async function stopActiveTimerSessionsForTask(
  taskId: string,
  options?: { supabase?: SupabaseServerClient; nowIso?: string },
) {
  const normalizedTaskId = taskId.trim();
  if (!normalizedTaskId) {
    return { errorMessage: "Task is required.", stoppedCount: 0 };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const { data: openSessions, error: openSessionsError } = await supabase
    .from("task_sessions")
    .select("id, started_at")
    .eq("task_id", normalizedTaskId)
    .is("ended_at", null)
    .order("started_at", { ascending: false });

  if (openSessionsError) {
    return {
      errorMessage: "Unable to verify active timer sessions for this task right now.",
      stoppedCount: 0,
    };
  }

  if (!openSessions || openSessions.length === 0) {
    return { errorMessage: null, stoppedCount: 0 };
  }

  const endedAtIso = options?.nowIso ?? new Date().toISOString();
  let stoppedCount = 0;

  for (const session of openSessions) {
    const finalizeResult = await finalizeOpenSessionById({
      supabase,
      sessionId: session.id,
      startedAtIso: session.started_at,
      endedAtIso,
    });

    if (finalizeResult.errorMessage) {
      return {
        errorMessage: "Unable to stop the active timer session for this task right now.",
        stoppedCount: 0,
      };
    }

    if (finalizeResult.finalized) {
      stoppedCount += 1;
    }
  }

  return { errorMessage: null, stoppedCount };
}

export async function deleteTimerSession(options?: {
  sessionId?: string;
  supabase?: SupabaseServerClient;
}): Promise<{ errorMessage: string | null }> {
  const sessionId = options?.sessionId?.trim();
  if (!sessionId) {
    return { errorMessage: "A timer session id is required to delete the session." };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);

  // Fail closed: an unverified identity must not delete session state, even if
  // the request-scoped client would be filtered by RLS.
  const ownerUserId = await getVerifiedUserId({ supabase });
  if (!ownerUserId) {
    return { errorMessage: "Your session expired. Sign in again to delete sessions." };
  }

  const { data: session, error } = await findTimerSessionById({
    supabase,
    sessionId,
    ownerUserId,
  });

  if (error) {
    return { errorMessage: "Unable to load the timer session." };
  }

  if (!session) {
    return { errorMessage: "No timer session matches this request." };
  }

  if (!session.ended_at) {
    // Deleting an open interval would silently drop tracked time; stop it first
    // so the duration is recorded through the canonical path.
    return { errorMessage: "Stop the timer before deleting this session." };
  }

  const { data, error: deleteError } = await supabase
    .from("task_sessions")
    .delete()
    .eq("id", sessionId)
    .eq("owner_user_id", ownerUserId)
    .select("id")
    .maybeSingle();

  if (deleteError) {
    return { errorMessage: "Unable to delete this session right now." };
  }

  if (!data) {
    return { errorMessage: "No timer session matches this request." };
  }

  return { errorMessage: null };
}

export const TIMER_HANDOFF_NOTE_MAX_LENGTH = 500;

/**
 * Save the optional "where I left off" note on the exact session that just
 * stopped. The session id comes from the stop redirect, but it is still
 * untrusted input: the update is scoped to the verified owner and to the task
 * the outcome prompt names, and it refuses an open or foreign row.
 */
export async function saveTimerSessionHandoffNote(
  input: { sessionId: string; taskId: string; note: string },
  options?: { supabase?: SupabaseServerClient; nowIso?: string },
) {
  const sessionId = input.sessionId.trim();
  const taskId = input.taskId.trim();
  if (!sessionId || !taskId) {
    return { errorMessage: "The stopped session could not be identified." };
  }

  // The input is single-line by design; collapse any transport-introduced
  // whitespace so the stored note stays one readable line.
  const note = input.note.replace(/\s+/g, " ").trim();
  if (!note) {
    return { errorMessage: null };
  }
  if (note.length > TIMER_HANDOFF_NOTE_MAX_LENGTH) {
    return {
      errorMessage: `Handoff note must be ${TIMER_HANDOFF_NOTE_MAX_LENGTH} characters or fewer.`,
    };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);

  // Fail closed: an unverified identity must not attach owner data.
  const ownerUserId = await getVerifiedUserId({ supabase });
  if (!ownerUserId) {
    return { errorMessage: "Your session expired. Sign in again to save the note." };
  }

  const updatedAtIso = options?.nowIso ?? new Date().toISOString();
  const { data, error } = await supabase
    .from("task_sessions")
    .update({ handoff_note: note, updated_at: updatedAtIso })
    .eq("id", sessionId)
    .eq("task_id", taskId)
    .eq("owner_user_id", ownerUserId)
    .not("ended_at", "is", null)
    .select("id")
    .maybeSingle();

  if (error) {
    return { errorMessage: "Unable to save the handoff note right now." };
  }
  if (!data) {
    return { errorMessage: "That stopped session no longer matches this task." };
  }

  return { errorMessage: null };
}

/**
 * Latest non-empty handoff note for a task, regardless of age. RLS keeps the
 * read owner-scoped; the Timer active card is the only consumer.
 */
export async function getLatestTaskHandoffNote(
  taskId: string,
  options?: { supabase?: SupabaseServerClient },
) {
  const normalizedTaskId = taskId.trim();
  if (!normalizedTaskId) {
    return { data: null, errorMessage: null };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const { data, error } = await supabase
    .from("task_sessions")
    .select("handoff_note")
    .eq("task_id", normalizedTaskId)
    .not("handoff_note", "is", null)
    .order("ended_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return { data: null, errorMessage: "Unable to load the last handoff note." };
  }

  return { data: data?.handoff_note ?? null, errorMessage: null };
}

export async function updateTimerSessionTimestamps(
  input: TimerSessionTimestampUpdateInput,
  options?: { supabase?: SupabaseServerClient; nowIso?: string },
) {
  const validationResult = validateTimerSessionTimestampUpdateInput(input);
  if (validationResult.errorMessage || !validationResult.data) {
    return {
      errorMessage:
        validationResult.errorMessage ?? "Session update request is invalid.",
    };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const { data: existingSession, error: existingSessionError } = await supabase
    .from("task_sessions")
    .select("id, ended_at")
    .eq("id", validationResult.data.sessionId)
    .limit(1)
    .maybeSingle();

  if (existingSessionError) {
    return { errorMessage: "Unable to load this session right now." };
  }

  if (!existingSession) {
    return { errorMessage: "Session not found." };
  }

  if (!existingSession.ended_at) {
    return { errorMessage: "Only completed sessions can be edited right now." };
  }

  const updatedAtIso = options?.nowIso ?? new Date().toISOString();
  const { error: updateError } = await supabase
    .from("task_sessions")
    .update({
      started_at: validationResult.data.startedAtIso,
      ended_at: validationResult.data.endedAtIso,
      duration_seconds: validationResult.data.durationSeconds,
      updated_at: updatedAtIso,
    })
    .eq("id", validationResult.data.sessionId)
    .not("ended_at", "is", null);

  if (updateError) {
    return { errorMessage: "Unable to update this session right now." };
  }

  return { errorMessage: null };
}

export async function resolveOpenTimerSessionConflict(options?: {
  supabase?: SupabaseServerClient;
  nowIso?: string;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const { data: openSessions, errorMessage } = await getOpenTimerSessions({ supabase });

  if (errorMessage || !openSessions) {
    return { errorMessage: "Unable to inspect open timer sessions." };
  }

  const resolution = resolveSessionConflict(openSessions, options?.nowIso ?? new Date().toISOString());
  if (!resolution) {
    return { errorMessage: null, resolvedCount: 0 };
  }

  for (const session of resolution.sessionsToClose) {
    const finalizeResult = await finalizeOpenSessionById({
      supabase,
      sessionId: session.id,
      startedAtIso: openSessions.find((openSession) => openSession.id === session.id)?.started_at ?? session.endedAtIso,
      endedAtIso: session.endedAtIso,
    });

    if (finalizeResult.errorMessage) {
      return { errorMessage: "Unable to resolve timer session conflict." };
    }
  }

  return { errorMessage: null, resolvedCount: resolution.sessionsToClose.length };
}

const TIMER_WINDOW_SESSION_PAGE_SIZE = 500;

/**
 * Sessions overlapping `[window.startIso, window.endIso)`.
 *
 * The lower bound is on `ended_at` (or an open session), not `started_at`, so a
 * session that started before the window and ended inside it still contributes
 * its clipped overlap. Paging is cursor-based on the immutable id so a window
 * wider than the 50-row display history is never silently truncated.
 */
async function loadSessionsOverlappingWindow(
  supabase: SupabaseServerClient,
  window: { startIso: string; endIso: string },
) {
  const rows: TimerAggregateSessionRow[] = [];
  let afterId: string | null = null;

  for (;;) {
    let query = supabase
      .from("task_sessions")
      .select("id, task_id, started_at, ended_at, duration_seconds, tasks(id, title)")
      .lt("started_at", window.endIso)
      .or(`ended_at.gte.${window.startIso},ended_at.is.null`)
      .order("id", { ascending: true })
      .limit(TIMER_WINDOW_SESSION_PAGE_SIZE);
    if (afterId !== null) query = query.gt("id", afterId);

    const { data, error } = await query;
    if (error) {
      return { data: null, errorMessage: "Failed to load timer window sessions." };
    }

    const page = data ?? [];
    rows.push(...page);
    if (page.length < TIMER_WINDOW_SESSION_PAGE_SIZE) break;
    afterId = page[page.length - 1].id;
  }

  return { data: rows, errorMessage: null };
}

export async function getTimerWorkspaceData(options?: {
  supabase?: SupabaseServerClient;
  now?: Date;
  timezone?: string;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const todayWindow = getCurrentDayWindow(now, options?.timezone);
  // DST-safe upper bound: the local day's end (next local midnight), not start+24h.
  const nextDayStartIso = options?.timezone
    ? getCurrentLocalDayWindow(options.timezone, now).endUtcIso
    : new Date(new Date(todayWindow.startIso).getTime() + 24 * 60 * 60 * 1000).toISOString();

  // Current local week (week start → now) and the last 7 local days including
  // today. The 7-day window is derived from the local calendar rather than
  // getRollingLocalWindow(7), which starts 7 full local days back and therefore
  // spans 8 local dates — dividing that by 7 would overstate a daily average.
  const weekWindow = getCurrentWeekWindow(options?.timezone, now);
  const currentLocalDay = getCurrentLocalDayWindow(options?.timezone, now);
  const sevenDayWindow = {
    startIso: getLocalDayWindow(
      currentLocalDay.timezone,
      addDaysToIsoDate(currentLocalDay.date, -6),
    ).startUtcIso,
    endIso: nowIso,
  };
  const aggregateStartIso =
    Date.parse(weekWindow.weekStartUtcIso) <= Date.parse(sevenDayWindow.startIso)
      ? weekWindow.weekStartUtcIso
      : sevenDayWindow.startIso;

  const [
    tasksResult,
    openSessionsResult,
    completedSessionsResult,
    weeklySessionsResult,
  ] = await Promise.all([
      (async () => {
        const ancestry = await loadArchivedAncestorScope(supabase);
        if (!ancestry.ok) throw new Error("Failed to load archived task ancestry.");

        return excludeArchivedAncestry(
          supabase
            .from("tasks")
            .select("id, title, status, projects(name, slug)")
            .is("archived_at", null)
            .not("status", "in", "(done,complete,completed,canceled,cancelled,review)"),
          ancestry.value,
        )
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(100);
      })(),
      supabase
        .from("task_sessions")
        .select(
          "id, task_id, started_at, tasks(id, title, description, status, priority, goals(title), projects(name, slug))",
        )
        .is("ended_at", null)
        .order("started_at", { ascending: false })
        .limit(10),
      supabase
        .from("task_sessions")
        .select(
          "id, task_id, started_at, ended_at, duration_seconds, tasks(id, title, projects(name))",
        )
        .not("ended_at", "is", null)
        .order("started_at", { ascending: false })
        .limit(50),
      loadSessionsOverlappingWindow(supabase, {
        startIso: aggregateStartIso,
        endIso: nextDayStartIso,
      }),
    ]);

  if (tasksResult.error) {
    throw new Error(`Failed to load tasks: ${tasksResult.error.message}`);
  }
  if (openSessionsResult.error) {
    throw new Error(`Failed to load open sessions: ${openSessionsResult.error.message}`);
  }
  if (completedSessionsResult.error) {
    throw new Error(`Failed to load completed sessions: ${completedSessionsResult.error.message}`);
  }
  if (weeklySessionsResult.errorMessage || !weeklySessionsResult.data) {
    throw new Error(
      `Failed to load weekly sessions: ${
        weeklySessionsResult.errorMessage ?? "unknown error"
      }`,
    );
  }

  // The aggregate scan already covers the whole local day.
  const weeklySessionRows = weeklySessionsResult.data;
  const todayStartMs = Date.parse(todayWindow.startIso);
  const nextDayStartMs = Date.parse(nextDayStartIso);
  const todaySessions = weeklySessionRows.filter((session) => {
    const startedMs = Date.parse(session.started_at);
    if (!Number.isFinite(startedMs) || startedMs >= nextDayStartMs) return false;
    if (session.ended_at === null) return true;
    const endedMs = Date.parse(session.ended_at);
    return Number.isFinite(endedMs) && endedMs >= todayStartMs;
  });

  const taskIds = [
    ...new Set([
      ...tasksResult.data.map((task) => task.id),
      ...openSessionsResult.data.map((session) => session.task_id),
      ...completedSessionsResult.data.map((session) => session.tasks?.id).filter(Boolean),
      ...weeklySessionRows.map((session) => session.task_id),
    ]),
  ] as string[];
  const taskTotalDurations = await getTaskTotalDurationMap(supabase, taskIds, nowIso);

  const aggregateSummary = calculateTimerAggregates(todaySessions, {
    nowIso,
    todayWindow,
    timezone: options?.timezone,
  });
  const todayTaskBreakdown = aggregateSummary.todayTaskBreakdown;
  const todayTotalDurationSeconds = aggregateSummary.todayTotalDurationSeconds;

  // Only the tasks the Timer page actually shows need a day count and an
  // estimate, so both reads stay bounded and grouped instead of lifetime-wide.
  const spotlightTaskIds = [
    ...new Set([
      ...openSessionsResult.data.map((session) => session.task_id),
      ...todayTaskBreakdown.slice(0, 6).map((row) => row.taskId),
    ]),
  ];
  const [taskActiveDayCounts, taskEstimates] = await Promise.all([
    getTaskActiveDayCountMap(
      supabase,
      spotlightTaskIds,
      options?.timezone ?? "UTC",
      nowIso,
    ),
    getTaskEstimateMinutesMap(supabase, spotlightTaskIds),
  ]);

  // Window sums are clipped per session by the canonical evidence rule, so a
  // session crossing a boundary contributes only its in-window seconds and is
  // never double-counted inside either KPI.
  const weekEvidence = calculateExecutionEvidenceForWindow(
    weeklySessionRows,
    { startIso: weekWindow.weekStartUtcIso, endIso: nowIso },
    { nowIso },
  );
  const sevenDayEvidence = calculateExecutionEvidenceForWindow(
    weeklySessionRows,
    sevenDayWindow,
    { nowIso },
  );
  const weekTotalSeconds = weekEvidence.totalTrackedSeconds;
  const sevenDayAvgSeconds = Math.round(sevenDayEvidence.totalTrackedSeconds / 7);

  const sessionHistory = completedSessionsResult.data
    .map((session) => ({
      id: session.id,
      taskId: session.task_id,
      taskTitle: session.tasks?.title ?? "Untitled task",
      projectName: session.tasks?.projects?.name ?? "Unknown project",
      startedAt: session.started_at,
      endedAt: session.ended_at,
      durationSeconds: getTaskSessionDurationSeconds(session, nowIso),
    }))
    .sort(
      (left, right) => new Date(right.startedAt).getTime() - new Date(left.startedAt).getTime(),
    );

  return {
    tasks: tasksResult.data,
    openSessions: openSessionsResult.data,
    todayWindow,
    todaySessions: todaySessions.map((session) => ({
      startedAt: session.started_at,
      endedAt: session.ended_at,
    })),
    todayTaskBreakdown,
    todayTotalDurationSeconds,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    sessionHistory,
    taskTotalDurations,
    taskActiveDayCounts,
    taskEstimates,
  } satisfies TimerWorkspaceData;
}

const TIMER_HISTORY_PAGE_SIZE = 500;

export type TimerHistorySession = {
  id: string;
  taskId: string;
  taskTitle: string;
  projectName: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  handoffNote: string | null;
};

/**
 * Completed sessions for one history view, mapped for presentation.
 *
 * Bounds are applied to `started_at` because every history view files a
 * session under the owner-local day it began on. Only the sessions a view
 * actually shows are read (Today/This Week), while By Task omits the window to
 * produce lifetime rollups. Paging is cursor-based on the immutable id so a
 * busy week is never silently truncated.
 */
export async function getTimerHistorySessions(options?: {
  supabase?: SupabaseServerClient;
  nowIso?: string;
  /** Inclusive start / exclusive end bound on `started_at`. */
  window?: { startIso: string; endIso: string };
}): Promise<{
  data: TimerHistorySession[] | null;
  errorMessage: string | null;
}> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const rows: TimerHistorySession[] = [];
  let afterId: string | null = null;

  for (;;) {
    let query = supabase
      .from("task_sessions")
      .select(
        "id, task_id, started_at, ended_at, duration_seconds, handoff_note, tasks(id, title, projects(name))",
      )
      .not("ended_at", "is", null)
      .order("id", { ascending: true })
      .limit(TIMER_HISTORY_PAGE_SIZE);
    if (options?.window) {
      query = query
        .gte("started_at", options.window.startIso)
        .lt("started_at", options.window.endIso);
    }
    if (afterId !== null) query = query.gt("id", afterId);

    const { data, error } = await query;
    if (error) {
      return { data: null, errorMessage: "Failed to load timer history." };
    }

    const page = data ?? [];
    for (const session of page) {
      // Grouping is by the local start day, so an unparseable start cannot be
      // placed anywhere; a valid zero-length row is kept as evidence.
      if (!Number.isFinite(Date.parse(session.started_at))) continue;
      rows.push({
        id: session.id,
        taskId: session.task_id,
        taskTitle: session.tasks?.title ?? "Untitled task",
        projectName: session.tasks?.projects?.name ?? "Unknown project",
        startedAt: session.started_at,
        endedAt: session.ended_at,
        durationSeconds: getTaskSessionDurationSeconds(session, nowIso),
        handoffNote: session.handoff_note,
      });
    }

    if (page.length < TIMER_HISTORY_PAGE_SIZE) break;
    afterId = page[page.length - 1].id;
  }

  rows.sort(
    (left, right) =>
      Date.parse(right.startedAt) - Date.parse(left.startedAt) ||
      right.id.localeCompare(left.id),
  );

  return { data: rows, errorMessage: null };
}

export type LatestStoppedSessionSummary = {
  taskId: string;
  taskTitle: string;
  endedAt: string;
  continueCandidate: { taskId: string; taskTitle: string } | null;
};

/**
 * One small owner-scoped read for the global idle-timer bar: the latest closed
 * session and, when its task is still startable, the Continue candidate.
 * RLS keeps the query owner-scoped. Failures return an error for the caller to
 * degrade gracefully without breaking the workspace layout.
 */
export async function getLatestStoppedSessionSummary(options?: {
  supabase?: SupabaseServerClient;
  /** Verified owner id, applied explicitly in addition to request-scoped RLS. */
  ownerUserId?: string;
}): Promise<{
  data: LatestStoppedSessionSummary | null;
  errorMessage: string | null;
}> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  let query = supabase
    .from("task_sessions")
    .select("task_id, ended_at, tasks(title, status, archived_at)")
    .not("ended_at", "is", null);
  if (options?.ownerUserId) {
    query = query.eq("owner_user_id", options.ownerUserId);
  }
  const { data, error } = await query
    .order("ended_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return {
      data: null,
      errorMessage: "Unable to load the latest stopped session.",
    };
  }
  if (!data || !data.ended_at) {
    return { data: null, errorMessage: null };
  }

  const taskTitle = data.tasks?.title ?? "Untitled task";
  const status = data.tasks?.status ?? null;
  const canContinue =
    status !== null &&
    !data.tasks?.archived_at &&
    !isTaskCompletedStatus(status) &&
    !isTaskCanceledStatus(status) &&
    status !== "review";

  return {
    data: {
      taskId: data.task_id,
      taskTitle,
      endedAt: data.ended_at,
      continueCandidate: canContinue
        ? { taskId: data.task_id, taskTitle }
        : null,
    },
    errorMessage: null,
  };
}

export async function getActiveTimerSession(options?: {
  supabase?: SupabaseServerClient;
  nowIso?: string;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const nowIso = options?.nowIso ?? new Date().toISOString();

  const { data, error } = await supabase
    .from("task_sessions")
    .select(
      "id, task_id, started_at, ended_at, duration_seconds, tasks(title, status, priority, goals(title), projects(name, slug))",
    )
    .is("ended_at", null)
    .order("started_at", { ascending: false })
    .limit(1);

  if (error) {
    return {
      data: null,
      errorMessage: "Could not load the active timer right now.",
    };
  }

  const session = data?.[0];
  if (!session) {
    return {
      data: null,
      errorMessage: null,
    };
  }

  return {
    data: mapToActiveTimerSession(session, nowIso),
    errorMessage: null,
  };
}

type TimerSummarySessionRow = TimerAggregateSessionRow & {
  id: string;
};

const TIMER_SUMMARY_PAGE_SIZE = 500;

/**
 * Complete owner-scoped session read for authoritative totals.
 *
 * The previous `.limit(120/150)` call silently understated lifetime and
 * tracked-today totals beyond that row count. Display history keeps its own
 * bounds; this path pages all rows with an immutable-id cursor and fails closed
 * on any page error instead of returning partial totals.
 */
async function loadTimerSummarySessions(
  supabase: SupabaseServerClient,
  ownerUserId?: string,
) {
  const rows: TimerSummarySessionRow[] = [];
  let afterId: string | null = null;

  for (;;) {
    let query = supabase
      .from("task_sessions")
      .select("id, task_id, started_at, ended_at, duration_seconds, tasks(title)")
      .order("id", { ascending: true })
      .limit(TIMER_SUMMARY_PAGE_SIZE);
    if (ownerUserId) {
      query = query.eq("owner_user_id", ownerUserId);
    }
    if (afterId !== null) {
      query = query.gt("id", afterId);
    }

    const { data, error } = await query;
    if (error) {
      return { data: null, errorMessage: "Could not load timer summary right now." };
    }

    const page = (data ?? []) as TimerSummarySessionRow[];
    rows.push(...page);
    if (page.length < TIMER_SUMMARY_PAGE_SIZE) break;
    afterId = page[page.length - 1].id;
  }

  return { data: rows, errorMessage: null };
}

export async function getTimerSummary(options?: {
  supabase?: SupabaseServerClient;
  now?: Date;
  timezone?: string;
  /** Selected owner-local date; keeps the summary window on the same day. */
  todayDate?: string;
  /** Verified owner id when supplied; RLS remains the fallback authority. */
  ownerUserId?: string;
}) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const todayWindow =
    options?.todayDate && options?.timezone
      ? (() => {
          const dayWindow = getLocalDayWindow(options.timezone, options.todayDate);
          return {
            startIso: dayWindow.startUtcIso,
            endIso: nowIso < dayWindow.endUtcIso ? nowIso : dayWindow.endUtcIso,
          };
        })()
      : getCurrentDayWindow(now, options?.timezone);
  const sessionResult = await loadTimerSummarySessions(
    supabase,
    options?.ownerUserId,
  );

  if (sessionResult.errorMessage || !sessionResult.data) {
    return {
      data: null,
      errorMessage: "Could not load timer summary right now.",
    };
  }

  const sessions = sessionResult.data;
  const aggregateSummary = calculateTimerAggregates(sessions, {
    nowIso,
    todayWindow,
    timezone: options?.timezone,
  });

  const summary: TimerSummary = {
    trackedTodaySeconds: aggregateSummary.trackedTodaySeconds,
    trackedTodayLabel: formatDurationLabel(aggregateSummary.trackedTodaySeconds),
    trackedTotalSeconds: aggregateSummary.trackedTotalSeconds,
    trackedTotalLabel: formatDurationLabel(aggregateSummary.trackedTotalSeconds),
    sessionsTodayCount: aggregateSummary.sessionsTodayCount,
    longestSessionSeconds: aggregateSummary.longestSessionSeconds,
    longestSessionLabel:
      typeof aggregateSummary.longestSessionSeconds === "number"
        ? formatDurationLabel(aggregateSummary.longestSessionSeconds)
        : null,
    longestSessionTaskTitle: aggregateSummary.longestSessionTaskTitle,
  };

  return {
    data: summary,
    errorMessage: null,
  };
}
