"use client";

import type { ComponentProps } from "react";
import dynamic from "next/dynamic";

import type { TaskDrawerHost } from "./task-drawer-host";

export type TaskDrawerHostLazyProps = ComponentProps<typeof TaskDrawerHost>;

/**
 * Code-split drawer host (host + properties/comments/attachments/planning).
 * Callers already render this only when a task is selected (`?task=`), so the
 * drawer chunk downloads on first selection instead of with the initial
 * /tasks or /today payload. Type-only import keeps the host module out of
 * this wrapper's static graph.
 */
const TaskDrawerHostImpl = dynamic(
  () => import("./task-drawer-host").then((mod) => mod.TaskDrawerHost),
  { ssr: false },
);

export function TaskDrawerHostLazy(props: TaskDrawerHostLazyProps) {
  return <TaskDrawerHostImpl {...props} />;
}
