// @vitest-environment jsdom
import assert from "node:assert/strict";
import { describe, test, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { OwnerScopedRealtimeRefresh } from "./owner-scoped-realtime-refresh";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";

type AnyPayload = Record<string, unknown>;
// Track calls to relevant functions
const routerRefreshCalls: number[] = [];
const subscribeCalls: {
  ownerUserId: string;
  tables: readonly string[];
  channelPrefix: string;
  onPayload: ((payload: RealtimePostgresChangesPayload<AnyPayload>) => void) | null;
}[] = [];
let unsubscribedCount = 0;
let activeOnPayload: ((payload: RealtimePostgresChangesPayload<AnyPayload>) => void) | null = null;

// Mock the dependencies before any imports that use them
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: () => {
      routerRefreshCalls.push(Date.now());
    },
  }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ channel: () => {} }),
}));

// Set up a more complete mock for subscribeToOwnerScopedRealtimeChanges
// that actually captures the onPayload callback
vi.mock("@/lib/supabase/realtime", () => {
  return {
    getRealtimePayloadUpdatedAt: (
      payload: RealtimePostgresChangesPayload<AnyPayload>,
    ) => {
      const newVal = "updated_at" in payload.new ? payload.new.updated_at : undefined;
      if (typeof newVal === "string" && newVal) return newVal;
      const oldVal = "updated_at" in payload.old ? payload.old.updated_at : undefined;
      return typeof oldVal === "string" ? oldVal : null;
    },
    subscribeToOwnerScopedRealtimeChanges: (
      _client: unknown,
      config: {
        ownerUserId: string;
        tables: readonly string[];
        channelPrefix: string;
        onPayload: (payload: RealtimePostgresChangesPayload<AnyPayload>) => void;
      },
    ) => {
      subscribeCalls.push({
        ownerUserId: config.ownerUserId,
        tables: config.tables,
        channelPrefix: config.channelPrefix,
        onPayload: config.onPayload,
      });
      activeOnPayload = config.onPayload;
      return () => {
        unsubscribedCount++;
        activeOnPayload = null;
      };
    },
  };
});

function resetMocks() {
  routerRefreshCalls.length = 0;
  subscribeCalls.length = 0;
  unsubscribedCount = 0;
  activeOnPayload = null;
}

function createPayload(
  eventType: "INSERT" | "UPDATE" | "DELETE",
  overrides: Partial<Record<string, unknown>> = {},
  table?: string,
): RealtimePostgresChangesPayload<Record<string, unknown>> {
  return {
    commit_timestamp: "2026-04-18T00:00:00.000Z",
    errors: [],
    eventType,
    schema: "public",
    table: table ?? "task_sessions",
    new: { owner_user_id: "user-1", updated_at: "2026-04-18T00:01:00.000Z", ...overrides },
    old: {},
  } as unknown as RealtimePostgresChangesPayload<Record<string, unknown>>;
}

describe("OwnerScopedRealtimeRefresh", () => {
  let rootElement: HTMLDivElement;
  let reactRoot: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    resetMocks();
    vi.useFakeTimers();
    // Simulate document being visible by default
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    rootElement = document.createElement("div");
    document.body.appendChild(rootElement);
    reactRoot = createRoot(rootElement);
  });

  afterEach(() => {
    // Always clean up, including when an assertion fails before unmount().
    act(() => { reactRoot.unmount(); });
    vi.useRealTimers();
    resetMocks();
    document.body.removeChild(rootElement);
  });

  function mount(props: Parameters<typeof OwnerScopedRealtimeRefresh>[0]) {
    act(() => {
      reactRoot.render(
        React.createElement(OwnerScopedRealtimeRefresh, props),
      );
    });
  }

  function unmount() {
    act(() => {
      reactRoot.unmount();
    });
  }

  test("subscribes with correct owner and tables when ownerUserId is provided", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions", "tasks"],
    });

    assert.equal(subscribeCalls.length, 1);
    assert.equal(subscribeCalls[0]!.ownerUserId, "user-1");
    assert.deepEqual(subscribeCalls[0]!.tables, ["task_sessions", "tasks"]);
    assert.equal(subscribeCalls[0]!.channelPrefix, "dashboard");
  });

  test("does not subscribe when ownerUserId is null", () => {
    mount({
      ownerUserId: null,
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
    });

    assert.equal(subscribeCalls.length, 0);
  });

  test("does not subscribe when tables is empty", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: [],
    });

    assert.equal(subscribeCalls.length, 0);
  });

  test("calls router.refresh() after debounce interval on payload", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 1000,
    });

    assert.ok(activeOnPayload);

    // Fire a payload
    act(() => {
      activeOnPayload!(createPayload("INSERT"));
    });

    // Should not refresh immediately
    assert.equal(routerRefreshCalls.length, 0);

    // Advance time partially
    act(() => {
      vi.advanceTimersByTime(500);
    });
    assert.equal(routerRefreshCalls.length, 0);

    // Advance to end of debounce
    act(() => {
      vi.advanceTimersByTime(501);
    });
    assert.equal(routerRefreshCalls.length, 1);
  });

  test("debounce: bursts of multiple payloads only trigger one refresh", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 1000,
    });

    assert.ok(activeOnPayload);

    // Fire multiple payloads in quick succession
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:02:00.000Z" }));
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:03:00.000Z" }));
    });

    // Only one timeout should be active
    act(() => {
      vi.advanceTimersByTime(1001);
    });
    assert.equal(routerRefreshCalls.length, 1);
  });

  test("never calls router.refresh() after unmount", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT"));
    });

    unmount();

    // Advance past debounce
    act(() => {
      vi.advanceTimersByTime(501);
    });
    assert.equal(routerRefreshCalls.length, 0);
  });

  test("skips router.refresh() when document is hidden", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    // Set document hidden
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });

    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT"));
    });

    // Advance past debounce
    act(() => {
      vi.advanceTimersByTime(501);
    });
    assert.equal(routerRefreshCalls.length, 0);

    unmount();
  });

  test("visibilitychange catch-up: pending hidden payload triggers refresh when visible", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    // Hidden: payload becomes pending
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
    });
    act(() => {
      vi.advanceTimersByTime(501);
    });
    assert.equal(routerRefreshCalls.length, 0);

    // Become visible and fire visibilitychange -> catch-up
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      vi.advanceTimersByTime(1);
    });
    assert.equal(routerRefreshCalls.length, 1);

    unmount();
  });

  test("visibilitychange coalescing: multiple hidden payloads yield one catch-up refresh", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:02:00.000Z" }));
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:03:00.000Z" }));
    });

    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      vi.advanceTimersByTime(1);
    });
    assert.equal(routerRefreshCalls.length, 1);

    unmount();
  });

  test("visibilitychange: no catch-up refresh after unmount", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT"));
    });

    unmount();

    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    // Listener removed; dispatch should not throw or refresh
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      vi.advanceTimersByTime(501);
    });
    assert.equal(routerRefreshCalls.length, 0);
  });

  test("visibilitychange coalescing: no duplicate timeout when one already pending", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    // Start a pending refresh while visible
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
    });
    // Now hide and trigger a hidden payload
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    act(() => {
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:02:00.000Z" }));
    });
    // visible again with an active timeout -> catch-up should not schedule a second
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      vi.advanceTimersByTime(501);
    });
    // Only the originally scheduled refresh fires
    assert.equal(routerRefreshCalls.length, 1);

    unmount();
  });

  test("calls router.refresh() when document becomes visible again (subsequent payload)", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    assert.ok(activeOnPayload);

    // First payload while hidden
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
    });
    act(() => {
      vi.advanceTimersByTime(501);
    });
    assert.equal(routerRefreshCalls.length, 0);

    // Second payload while visible
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    act(() => {
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:02:00.000Z" }));
    });
    act(() => {
      vi.advanceTimersByTime(501);
    });
    assert.equal(routerRefreshCalls.length, 1);
  });

  test("cleanup: clears timeout and unsubscribes on unmount", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
    });

    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT"));
    });

    assert.equal(unsubscribedCount, 0);

    unmount();

    // Should have unsubscribed
    assert.equal(unsubscribedCount, 1);

    // Timeout should have been cleared so no refresh
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    assert.equal(routerRefreshCalls.length, 0);
  });

  test("uses default debounce of 1000ms", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
    });

    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT"));
    });

    // At 999ms, should not have fired
    act(() => {
      vi.advanceTimersByTime(999);
    });
    assert.equal(routerRefreshCalls.length, 0);

    // At 1000ms, should fire
    act(() => {
      vi.advanceTimersByTime(1);
    });
    assert.equal(routerRefreshCalls.length, 1);
  });

  test("table/event filtering: filters by event type", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 100,
      eventFilter: {
        events: ["DELETE"],
      },
    });

    assert.ok(activeOnPayload);

    // INSERT should be filtered out
    act(() => {
      activeOnPayload!(createPayload("INSERT"));
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    assert.equal(routerRefreshCalls.length, 0);

    // DELETE should trigger refresh
    act(() => {
      activeOnPayload!(createPayload("DELETE"));
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    assert.equal(routerRefreshCalls.length, 1);
  });

  test("table/event filtering: filters by table", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions", "tasks"],
      refreshDebounceMs: 100,
      eventFilter: {
        tables: ["tasks"],
      },
    });

    assert.ok(activeOnPayload);

    // task_sessions event should be filtered out
    act(() => {
      activeOnPayload!(createPayload("INSERT", {}, "task_sessions"));
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    assert.equal(routerRefreshCalls.length, 0);

    // tasks event should trigger refresh
    act(() => {
      activeOnPayload!(createPayload("UPDATE", {}, "tasks"));
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    assert.equal(routerRefreshCalls.length, 1);
  });

  test("skips refresh when payload has stale updated_at", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 100,
    });

    assert.ok(activeOnPayload);

    // First payload with later timestamp
    act(() => {
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:05:00.000Z" }));
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    assert.equal(routerRefreshCalls.length, 1);

    // Second payload with earlier timestamp should be skipped
    act(() => {
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:03:00.000Z" }));
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    assert.equal(routerRefreshCalls.length, 1);
  });

  test("the isMountedRef prevents stale callbacks after rapid remounts", () => {
    // Simulate a fast re-render cycle
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 500,
    });

    const firstOnPayload = activeOnPayload;
    assert.ok(firstOnPayload);

    // Unmount first instance
    unmount();

    // Create a new root for the second mount
    const rootElement2 = document.createElement("div");
    document.body.appendChild(rootElement2);
    const reactRoot2 = createRoot(rootElement2);

    act(() => {
      reactRoot2.render(
        React.createElement(OwnerScopedRealtimeRefresh, {
          ownerUserId: "user-1",
          channelPrefix: "dashboard",
          tables: ["task_sessions"],
          refreshDebounceMs: 500,
        }),
      );
    });

    // The old onPayload should still have a reference to the old closure,
    // but the component's isMountedRef should be false after unmount.
    // Fire from old subscriber (simulating a stale closure edge case)
    assert.ok(firstOnPayload);
    act(() => {
      firstOnPayload(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
    });
    act(() => {
      vi.advanceTimersByTime(501);
    });

    // Old closure's timeout should not fire
    const refreshCountAfterStale = routerRefreshCalls.length;

    // Fire from new subscriber - should work
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:02:00.000Z" }));
    });
    act(() => {
      vi.advanceTimersByTime(501);
    });

    // The stale one should NOT have fired (0), but the new one should fire
    // So total should be 1
    assert.equal(refreshCountAfterStale, 0);
    assert.equal(routerRefreshCalls.length, 1);

    act(() => {
      reactRoot2.unmount();
    });
    document.body.removeChild(rootElement2);
  });
  test("same-root resubscription refreshes new events and ignores the old subscription", () => {
    mount({ ownerUserId: "user-1", channelPrefix: "dashboard", tables: ["task_sessions"], refreshDebounceMs: 100 });
    const oldOnPayload = subscribeCalls[0]!.onPayload;
    assert.ok(oldOnPayload);

    // Re-render the existing component: refs survive effect cleanup/setup.
    mount({ ownerUserId: "user-1", channelPrefix: "dashboard", tables: ["tasks"], refreshDebounceMs: 100 });
    assert.equal(subscribeCalls.length, 2);
    assert.equal(unsubscribedCount, 1);
    assert.deepEqual(subscribeCalls[1]!.tables, ["tasks"]);
    const newOnPayload = subscribeCalls[1]!.onPayload;
    assert.ok(newOnPayload);
    act(() => {
      newOnPayload(createPayload("INSERT", { updated_at: "2026-04-18T00:02:00.000Z" }, "tasks"));
      vi.advanceTimersByTime(101);
    });
    assert.equal(routerRefreshCalls.length, 1, "new subscription must refresh after effect cleanup/setup");

    act(() => {
      oldOnPayload(createPayload("UPDATE", { updated_at: "2026-04-18T00:10:00.000Z" }));
      vi.advanceTimersByTime(101);
    });
    assert.equal(routerRefreshCalls.length, 1, "old subscription must not refresh after cleanup");
    act(() => {
      newOnPayload(createPayload("UPDATE", { updated_at: "2026-04-18T00:03:00.000Z" }, "tasks"));
      // Past the 1000ms debounce AND the 3000ms coalescing window since the
      // previous refresh — the new payload must still refresh exactly once.
      vi.advanceTimersByTime(3101);
    });
    assert.equal(routerRefreshCalls.length, 2, "old subscription must not poison timestamp filtering");
    unmount();
  });

  test("owner switch resets the watermark so the new owner's earlier events refresh", () => {
    mount({ ownerUserId: "owner-a", channelPrefix: "today", tables: ["task_sessions"], refreshDebounceMs: 100 });
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("UPDATE", { owner_user_id: "owner-a", updated_at: "2026-04-18T00:05:00.000Z" }));
      vi.advanceTimersByTime(101);
    });
    assert.equal(routerRefreshCalls.length, 1);

    // In-place owner change: the effect cleans up and resubscribes on the same root.
    mount({ ownerUserId: "owner-b", channelPrefix: "today", tables: ["task_sessions"], refreshDebounceMs: 100 });
    assert.equal(subscribeCalls.length, 2);
    const ownerBOnPayload = subscribeCalls[1]!.onPayload;
    assert.ok(ownerBOnPayload);

    act(() => {
      ownerBOnPayload(createPayload("UPDATE", { owner_user_id: "owner-b", updated_at: "2026-04-18T00:03:00.000Z" }));
      vi.advanceTimersByTime(101);
    });
    assert.equal(
      routerRefreshCalls.length,
      2,
      "owner B's earlier updated_at must not be suppressed by owner A's watermark",
    );
    unmount();
  });

  test("queued debounce defers refresh when hidden before execution", () => {
    mount({ ownerUserId: "user-1", channelPrefix: "dashboard", tables: ["task_sessions"], refreshDebounceMs: 100 });
    assert.ok(activeOnPayload);
    act(() => { activeOnPayload!(createPayload("INSERT")); });
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => { vi.advanceTimersByTime(101); });
    assert.equal(routerRefreshCalls.length, 0, "queued debounce must not refresh a hidden tab");

    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(1);
    });
    assert.equal(routerRefreshCalls.length, 1, "pending work must reconcile once on visibility");
    act(() => { vi.advanceTimersByTime(200); });
    assert.equal(routerRefreshCalls.length, 1);
    unmount();
  });

  test("queued catch-up defers again when hidden before execution", () => {
    mount({ ownerUserId: "user-1", channelPrefix: "dashboard", tables: ["task_sessions"], refreshDebounceMs: 100 });
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    assert.ok(activeOnPayload);
    act(() => { activeOnPayload!(createPayload("INSERT")); });
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => { vi.advanceTimersByTime(1); });
    assert.equal(routerRefreshCalls.length, 0, "queued catch-up must not refresh a hidden tab");

    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(1);
    });
    assert.equal(routerRefreshCalls.length, 1, "pending catch-up must survive hiding again");
    act(() => { vi.advanceTimersByTime(200); });
    assert.equal(routerRefreshCalls.length, 1);
    unmount();
  });

  test("reconcileOnVisibility=false drops a payload buffered while hidden", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "timer",
      tables: ["task_sessions"],
      refreshDebounceMs: 100,
      reconcileOnVisibility: false,
    });

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
    });
    act(() => { vi.advanceTimersByTime(200); });
    assert.equal(routerRefreshCalls.length, 0);

    // The verified TimerSyncStatus owns this transition; the realtime
    // component must drop the pending flag rather than refresh as well.
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => { vi.advanceTimersByTime(200); });
    assert.equal(routerRefreshCalls.length, 0, "verified reconcile owns visibility");

    // A subsequent visible payload still refreshes normally.
    act(() => {
      activeOnPayload!(createPayload("UPDATE", { updated_at: "2026-04-18T00:02:00.000Z" }));
    });
    act(() => { vi.advanceTimersByTime(101); });
    assert.equal(routerRefreshCalls.length, 1);

    unmount();
  });

  test("reconcileOnVisibility defaults to true for other pages", () => {
    mount({
      ownerUserId: "user-1",
      channelPrefix: "dashboard",
      tables: ["task_sessions"],
      refreshDebounceMs: 100,
    });

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    assert.ok(activeOnPayload);
    act(() => {
      activeOnPayload!(createPayload("INSERT", { updated_at: "2026-04-18T00:01:00.000Z" }));
    });
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => { vi.advanceTimersByTime(1); });
    assert.equal(routerRefreshCalls.length, 1, "default behavior must keep the catch-up refresh");

    unmount();
  });
});
