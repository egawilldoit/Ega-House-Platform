import { Ban, CheckCircle2, Circle, CircleDot, CircleSlash, Eye } from "lucide-react";
import { cn } from "@/lib/utils";

const STATUS_LABELS = {
  todo: "To do",
  in_progress: "In progress",
  review: "In review",
  done: "Done",
  blocked: "Blocked",
  canceled: "Canceled",
} as const;

export type TaskStatusIconName = keyof typeof STATUS_LABELS;

const STATUS_ICONS = {
  todo: Circle,
  in_progress: CircleDot,
  review: Eye,
  done: CheckCircle2,
  blocked: Ban,
  canceled: CircleSlash,
} as const;

const STATUS_CLASSES: Record<TaskStatusIconName, string> = {
  todo: "text-[color:var(--ega-text-tertiary)]",
  in_progress: "text-[color:var(--status-info)]",
  review: "text-[color:var(--status-review)]",
  done: "text-[color:var(--status-healthy)]",
  blocked: "text-[color:var(--status-overdue)]",
  canceled: "text-[color:var(--status-overdue)] opacity-80",
};

type StatusIconProps = {
  status: TaskStatusIconName;
  /** Override the accessible name; defaults to the status label. */
  label?: string;
  /** Hide from assistive tech when a visible label already names the status. */
  decorative?: boolean;
  className?: string;
};

/**
 * Canonical task-status glyph. Colour comes from the `status-*` token
 * namespace, so it follows the light/dark theme without hard-coded values.
 */
export function StatusIcon({ status, label, decorative = false, className }: StatusIconProps) {
  const Icon = STATUS_ICONS[status];
  const accessibleName = label ?? STATUS_LABELS[status];

  return (
    <Icon
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : accessibleName}
      role={decorative ? undefined : "img"}
      className={cn("size-3.5 shrink-0", STATUS_CLASSES[status], className)}
    />
  );
}

export function taskStatusLabel(status: TaskStatusIconName) {
  return STATUS_LABELS[status];
}
