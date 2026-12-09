import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { setWidgetSnapshot } from "../../../modules/ega-widgets";
import { useOutboxEntries } from "../outbox/useOutbox";
import { getLocalTodayIso } from "../tasks/grouping";
import { useTasks } from "../tasks/queries";
import { useTimerWorkspace } from "../timer/useTimer";
import { buildWidgetSnapshot, serializeWidgetSnapshot } from "./snapshot";

/**
 * Root syncer (mounted once while authenticated): pushes a display-only
 * snapshot to the Android widget whenever tasks, the active timer, the
 * outbox, or the calendar day changes. Identical snapshots skip the native
 * write, and the widget itself never wakes JS.
 */
export function WidgetSyncer() {
  const tasksQuery = useTasks("active");
  const workspaceQuery = useTimerWorkspace();
  const outboxEntries = useOutboxEntries();
  const [todayIso, setTodayIso] = useState(() => getLocalTodayIso());
  const lastJsonRef = useRef<string | null>(null);

  // Midnight rollover: refresh the local day when the app comes back.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setTodayIso(getLocalTodayIso());
    });
    return () => subscription.remove();
  }, []);

  const tasks = tasksQuery.data?.tasks;
  const counters = tasksQuery.data?.counters;
  const activeSession = workspaceQuery.data?.activeSession ?? null;
  const queuedCount = outboxEntries.length;

  useEffect(() => {
    if (!tasks) return;

    const snapshot = buildWidgetSnapshot({
      tasks,
      activeSession,
      queuedCount,
      todayIso,
      // Full-set counters: the loaded page may be truncated at the limit.
      counts: counters
        ? { overdueCount: counters.overdue, todayCount: counters.dueToday }
        : undefined,
    });
    const json = serializeWidgetSnapshot(snapshot);
    if (json === lastJsonRef.current) return;
    lastJsonRef.current = json;
    setWidgetSnapshot(json);
  }, [tasks, counters, activeSession, queuedCount, todayIso]);

  return null;
}
