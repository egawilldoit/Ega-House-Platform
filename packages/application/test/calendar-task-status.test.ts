import assert from "node:assert/strict";
import test from "node:test";
import {
  previewTaskReschedule,
  getTaskCalendarSyncStatus,
  type CalendarTaskSyncStatus,
  type CalendarTaskStatusRepository,
} from "../src/calendar-sync/task-status";
const actor = { userId: "owner" };
function fixture() {
  const value: CalendarTaskSyncStatus = {
    connection: {
      connected: true,
      needsReconnect: false,
      accountEmail: "owner@example.com",
      calendarId: "primary",
      destinationKey: "subject|primary",
    },
    run: null,
    pausedRun: null,
    tasks: [
      {
        taskId: "task",
        taskTitle: "Work",
        scheduledStartAt: "2026-12-10T10:00:00Z",
        scheduledEndAt: "2026-12-10T11:30:00Z",
        calendarSyncEnabled: true,
        calendarReminderMinutes: 10,
        linkedEventId: "existing",
        linkedEventProvenance: "active_mapping",
        destinationMismatch: false,
        syncStatus: "synced",
        failureReason: null,
        exclusionReason: null,
        lastSyncedAt: null,
        jobStatus: null,
        attempts: null,
        generation: 3,
      },
    ],
  };
  const calls: string[] = [];
  const repository: CalendarTaskStatusRepository = {
    getStatus: async () => {
      calls.push("status");
      return { ok: true, value };
    },
    findConflicts: async (_actor, taskId, start, end) => {
      calls.push(`overlap:${taskId}:${start}:${end}`);
      return {
        ok: true,
        value: [
          { taskId: "other", title: "Overlap", scheduledStartAt: start, scheduledEndAt: end },
        ],
      };
    },
    retry: async () => {
      throw new Error("Preview must never write");
    },
  };
  return {
    repository,
    value,
    calls,
    timeContext: {
      getTimezone: async () => ({ ok: true as const, value: "Europe/Paris" }),
      setTimezone: async () => {
        throw new Error("Preview must never write");
      },
    },
  };
}
test("explicit preview normalizes owner timezone, reports conflicts and reuses active identity without writes", async () => {
  const deps = fixture();
  const result = await previewTaskReschedule(actor, deps, {
    taskId: "task",
    start: "2026-12-12T14:00",
    end: "2026-12-12T15:00",
  });
  assert.ok(result.ok);
  assert.equal(result.data.proposed.scheduledStartAt, "2026-12-12T13:00:00.000Z");
  assert.equal(result.data.proposed.durationMinutes, 60);
  assert.equal(result.data.calendarImpact.willReuseEventId, true);
  assert.equal(result.data.calendarImpact.action, "update_existing_event");
  assert.equal(result.data.conflicts[0].taskId, "other");
  assert.equal(deps.calls.length, 2);
});
test("target shift preserves wall duration and rejects mixed inputs", async () => {
  const deps = fixture();
  const result = await previewTaskReschedule(actor, deps, {
    taskId: "task",
    targetDate: "2026-12-15",
    targetTime: "09:15",
  });
  assert.ok(result.ok);
  assert.equal(result.data.proposed.scheduledStartAt, "2026-12-15T08:15:00.000Z");
  assert.equal(result.data.proposed.scheduledEndAt, "2026-12-15T09:45:00.000Z");
  assert.equal(
    (
      await previewTaskReschedule(actor, deps, {
        taskId: "task",
        targetDate: "2026-12-15",
        start: "2026-12-15T09:00",
      })
    ).ok,
    false,
  );
});
test("legacy destination fallback is never promised as safe event reuse; disconnected previews warn", async () => {
  const deps = fixture();
  deps.value.tasks[0].linkedEventProvenance = "legacy_unverified";
  const result = await previewTaskReschedule(actor, deps, {
    taskId: "task",
    start: "2026-12-12T14:00",
    end: "2026-12-12T15:00",
    timezone: "UTC",
  });
  assert.ok(result.ok);
  assert.equal(result.data.calendarImpact.willReuseEventId, false);
  assert.ok(result.data.calendarImpact.warning);
  deps.value.connection.connected = false;
  const disconnected = await previewTaskReschedule(actor, deps, {
    taskId: "task",
    targetDate: "2026-12-15",
  });
  assert.ok(disconnected.ok);
  assert.equal(disconnected.data.calendarImpact.action, "no_calendar_change");
});
test("status validates bounded reads", async () => {
  const deps = fixture();
  assert.equal((await getTaskCalendarSyncStatus(actor, deps.repository, { limit: 51 })).ok, false);
  assert.equal(deps.calls.length, 0);
});
