import type { NotificationRequest } from "expo-notifications";
import type {
  MobileTaskListItem,
} from "@ega/contracts/mobile";
import type { TrackingNudge, TrackingNudgeKind } from "@ega/domain/tracking";

import {
  REMINDERS_CHANNEL_ID,
  TRACKING_NUDGE_CATEGORY_ID,
  TRACKING_NUDGES_CHANNEL_ID,
} from "./channels";

export const TRACKING_NUDGE_PREFIX = "ega-track:";
export const TASK_REMINDER_PREFIX = "ega-task:";
export const OWNED_NOTIFICATION_PREFIXES = [TRACKING_NUDGE_PREFIX, TASK_REMINDER_PREFIX] as const;
export const MAX_TRACKING_NOTIFICATIONS = 150;

/** What a local notification should look like once scheduled. */
export type DesiredNotification = {
  identifier: string;
  title: string;
  body: string;
  atMs: number;
  data: Record<string, string>;
  categoryIdentifier: string | null;
};

/** Normalized view of an already scheduled notification request. */
export type ScheduledNotificationSnapshot = {
  identifier: string;
  title: string;
  body: string;
  atMs: number | null;
  data: Record<string, unknown>;
  categoryIdentifier: string | null;
};

export type PendingTaskReminder = {
  reminderId: string;
  taskId: string;
  taskTitle: string;
  remindAt: string;
};

const NUDGE_COPY: Record<TrackingNudgeKind, Readonly<{ title: string; body: string }>> = {
  start_day: { title: "Start your timer?", body: "Your work day just started." },
  idle: { title: "No timer running", body: "Tap to continue where you left off." },
  long_session: { title: "Still working?", body: "Your timer has been running for a while." },
  end_of_day: { title: "Day finished", body: "Check today's untracked time." },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (!isRecord(value)) return "{}";
  const entries = Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
  return `{${entries.join(",")}}`;
}

function notificationChannelId(identifier: string): string {
  return identifier.startsWith(TASK_REMINDER_PREFIX)
    ? REMINDERS_CHANNEL_ID
    : TRACKING_NUDGES_CHANNEL_ID;
}

export function isOwnedNotificationIdentifier(identifier: string): boolean {
  return OWNED_NOTIFICATION_PREFIXES.some((prefix) => identifier.startsWith(prefix));
}

/** Pending task reminders that are still in the future, for every delivery mode. */
export function pendingTaskReminders(
  tasks: readonly MobileTaskListItem[],
  nowMs: number,
): PendingTaskReminder[] {
  const reminders: PendingTaskReminder[] = [];
  for (const task of tasks) {
    if (task.archivedAt !== null) continue;
    for (const reminder of task.reminders) {
      if (reminder.status !== "pending") continue;
      const atMs = Date.parse(reminder.remindAt);
      if (!Number.isFinite(atMs) || atMs <= nowMs) continue;
      reminders.push({
        reminderId: reminder.id,
        taskId: task.id,
        taskTitle: task.title,
        remindAt: reminder.remindAt,
      });
    }
  }
  return reminders;
}

/**
 * Pure desired-schedule builder. Starts from planned tracking nudges plus
 * pending task reminders, keeps only future items, and caps the total at 150
 * soonest-first so Android never gets an unbounded alarm queue.
 */
export function buildTrackingNotifications(input: Readonly<{
  nowMs: number;
  nudges: readonly TrackingNudge[];
  taskReminders: readonly PendingTaskReminder[];
  limit?: number;
}>): DesiredNotification[] {
  const wanted = new Map<string, DesiredNotification>();

  for (const nudge of input.nudges) {
    const atMs = Date.parse(nudge.atIso);
    if (!Number.isFinite(atMs) || atMs <= input.nowMs) continue;
    const identifier = `${TRACKING_NUDGE_PREFIX}${nudge.kind}:${nudge.atIso}`;
    if (wanted.has(identifier)) continue;
    const copy = NUDGE_COPY[nudge.kind];
    wanted.set(identifier, {
      identifier,
      title: copy.title,
      body: copy.body,
      atMs,
      data: { kind: "tracking", nudge: nudge.kind },
      categoryIdentifier:
        nudge.kind === "start_day" || nudge.kind === "idle"
          ? TRACKING_NUDGE_CATEGORY_ID
          : null,
    });
  }

  for (const reminder of input.taskReminders) {
    const atMs = Date.parse(reminder.remindAt);
    if (!Number.isFinite(atMs) || atMs <= input.nowMs) continue;
    const identifier = `${TASK_REMINDER_PREFIX}${reminder.reminderId}`;
    if (wanted.has(identifier)) continue;
    wanted.set(identifier, {
      identifier,
      title: "Task reminder",
      body: reminder.taskTitle,
      atMs,
      data: {
        kind: "task-reminder",
        taskId: reminder.taskId,
        reminderId: reminder.reminderId,
      },
      categoryIdentifier: null,
    });
  }

  const requestedLimit = input.limit;
  const limit =
    typeof requestedLimit === "number" && Number.isFinite(requestedLimit)
      ? Math.max(0, Math.min(MAX_TRACKING_NOTIFICATIONS, Math.floor(requestedLimit)))
      : MAX_TRACKING_NOTIFICATIONS;

  return [...wanted.values()]
    .sort((left, right) =>
      left.atMs !== right.atMs
        ? left.atMs - right.atMs
        : left.identifier.localeCompare(right.identifier),
    )
    .slice(0, limit);
}

function sameNotification(
  existing: ScheduledNotificationSnapshot,
  desired: DesiredNotification,
): boolean {
  return (
    existing.title === desired.title &&
    existing.body === desired.body &&
    existing.atMs === desired.atMs &&
    (existing.categoryIdentifier ?? null) === (desired.categoryIdentifier ?? null) &&
    canonicalJson(existing.data) === canonicalJson(desired.data)
  );
}

export type NotificationReconcilePlan = {
  cancel: string[];
  schedule: DesiredNotification[];
};

/**
 * Pure diff: cancel only managed-prefix items that are unwanted or changed,
 * schedule missing or changed items, and leave everything else alone.
 */
export function diffTrackingNotifications(
  existing: readonly ScheduledNotificationSnapshot[],
  desired: readonly DesiredNotification[],
  managedPrefixes: readonly string[] = OWNED_NOTIFICATION_PREFIXES,
): NotificationReconcilePlan {
  const manage = (identifier: string) =>
    managedPrefixes.some((prefix) => identifier.startsWith(prefix));

  const desiredInScope = desired.filter((item) => manage(item.identifier));
  const desiredById = new Map(desiredInScope.map((item) => [item.identifier, item]));
  const existingInScope = new Map<string, ScheduledNotificationSnapshot>();
  for (const item of existing) {
    if (!manage(item.identifier)) continue;
    if (!existingInScope.has(item.identifier)) existingInScope.set(item.identifier, item);
  }

  const cancel: string[] = [];
  for (const [identifier, item] of existingInScope) {
    const next = desiredById.get(identifier);
    if (!next || !sameNotification(item, next)) cancel.push(identifier);
  }

  const schedule: DesiredNotification[] = [];
  for (const item of desiredInScope) {
    const current = existingInScope.get(item.identifier);
    if (!current || !sameNotification(current, item)) schedule.push(item);
  }

  return { cancel, schedule };
}

export type TrackingNotificationAdapter = {
  getScheduled(): Promise<readonly ScheduledNotificationSnapshot[]>;
  cancel(identifier: string): Promise<void>;
  schedule(item: DesiredNotification): Promise<void>;
};

export type TrackingNotificationReconciler = {
  reconcile(
    desired: readonly DesiredNotification[],
    options?: Readonly<{ managedPrefixes?: readonly string[] }>,
  ): Promise<void>;
  cancelAll(): Promise<void>;
};

/**
 * Serialized reconciler: applies run one after another so two syncs cannot
 * interleave native schedule/cancel calls. Failures leave existing schedules
 * as they are and never reject the caller.
 */
export function createTrackingNotificationReconciler(
  adapter: TrackingNotificationAdapter,
): TrackingNotificationReconciler {
  let tail: Promise<void> = Promise.resolve();

  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const run = tail.then(work, work).catch(() => {});
    tail = run;
    return run;
  };

  return {
    reconcile(desired, options) {
      const snapshot = desired.map((item) => ({ ...item, data: { ...item.data } }));
      const prefixes = [...(options?.managedPrefixes ?? OWNED_NOTIFICATION_PREFIXES)];
      return enqueue(async () => {
        const existing = await adapter.getScheduled();
        const plan = diffTrackingNotifications(existing, snapshot, prefixes);
        for (const identifier of plan.cancel) {
          await adapter.cancel(identifier);
        }
        for (const item of plan.schedule) {
          await adapter.schedule(item);
        }
      });
    },
    cancelAll() {
      return enqueue(async () => {
        const existing = await adapter.getScheduled();
        for (const item of existing) {
          if (isOwnedNotificationIdentifier(item.identifier)) {
            await adapter.cancel(item.identifier);
          }
        }
      });
    },
  };
}

function readTriggerAtMs(trigger: unknown): number | null {
  if (typeof trigger === "number") return Number.isFinite(trigger) ? trigger : null;
  if (typeof trigger === "string") {
    const ms = Date.parse(trigger);
    return Number.isFinite(ms) ? ms : null;
  }
  if (trigger instanceof Date) {
    const ms = trigger.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (!isRecord(trigger)) return null;
  if (typeof trigger.value === "number" && Number.isFinite(trigger.value)) return trigger.value;
  if (typeof trigger.timestamp === "number" && Number.isFinite(trigger.timestamp)) {
    return trigger.timestamp;
  }
  if ("date" in trigger) {
    const date = trigger.date;
    if (typeof date === "number" && Number.isFinite(date)) return date;
    if (typeof date === "string") {
      const ms = Date.parse(date);
      return Number.isFinite(ms) ? ms : null;
    }
    if (date instanceof Date) {
      const ms = date.getTime();
      return Number.isFinite(ms) ? ms : null;
    }
  }
  return null;
}

function toScheduledSnapshot(request: NotificationRequest): ScheduledNotificationSnapshot {
  const { content } = request;
  return {
    identifier: request.identifier,
    title: content.title ?? "",
    body: content.body ?? "",
    atMs: readTriggerAtMs(request.trigger),
    data: content.data ?? {},
    categoryIdentifier: content.categoryIdentifier ?? null,
  };
}

export const nativeTrackingNotificationAdapter: TrackingNotificationAdapter = {
  async getScheduled() {
    const Notifications = await import("expo-notifications");
    const requests = await Notifications.getAllScheduledNotificationsAsync();
    return requests.map(toScheduledSnapshot);
  },
  async cancel(identifier) {
    const Notifications = await import("expo-notifications");
    await Notifications.cancelScheduledNotificationAsync(identifier);
  },
  async schedule(item) {
    const Notifications = await import("expo-notifications");
    await Notifications.scheduleNotificationAsync({
      identifier: item.identifier,
      content: {
        title: item.title,
        body: item.body,
        data: item.data,
        ...(item.categoryIdentifier !== null
          ? { categoryIdentifier: item.categoryIdentifier }
          : {}),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(item.atMs),
        channelId: notificationChannelId(item.identifier),
      },
    });
  },
};

const defaultReconciler = createTrackingNotificationReconciler(nativeTrackingNotificationAdapter);

export function reconcileTrackingNotifications(
  desired: readonly DesiredNotification[],
  options?: Readonly<{ managedPrefixes?: readonly string[] }>,
): Promise<void> {
  return defaultReconciler.reconcile(desired, options);
}

export function cancelAllTrackingNotifications(): Promise<void> {
  return defaultReconciler.cancelAll();
}

export type ForegroundNotificationBehavior = {
  shouldShowBanner: boolean;
  shouldShowList: boolean;
  shouldPlaySound: boolean;
  shouldSetBadge: boolean;
};

/**
 * Reminders stay visible in the foreground; start/day idle nudges are hidden
 * when the cached workspace proves a timer is already running.
 */
export function foregroundNotificationBehavior(
  data: unknown,
  hasRunningTimer: boolean,
): ForegroundNotificationBehavior {
  const suppress =
    hasRunningTimer &&
    isRecord(data) &&
    data.kind === "tracking" &&
    (data.nudge === "start_day" || data.nudge === "idle");
  if (suppress) {
    return {
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    };
  }
  return {
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  };
}

/** Installs the foreground handler without touching native modules in tests. */
export async function installForegroundNotificationHandler(
  isTimerRunning: () => boolean,
): Promise<void> {
  try {
    const Notifications = await import("expo-notifications");
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        let running = false;
        try {
          running = isTimerRunning();
        } catch {
          running = false;
        }
        return foregroundNotificationBehavior(notification.request.content.data, running);
      },
    });
  } catch {
    // Web/iOS/unit tests have no native notifications module: safe no-op.
  }
}
