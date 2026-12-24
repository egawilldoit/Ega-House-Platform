"use client";

import { useSortable, defaultAnimateLayoutChanges } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Archive, ArrowRight, MessageSquare, MoreHorizontal, Play, Sun } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { planTaskForTodayAction } from "@/app/(workspace)/tasks/actions";
import { switchTimerAction } from "@/app/(workspace)/timer/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TaskDueDateLabel } from "@/components/tasks/task-due-date-label";
import { formatTaskScheduleSummary } from "@/lib/calendar-schedule-draft";
import { useDisplayTimezone } from "@/lib/hooks/use-display-timezone";
import { isTaskCompletedStatus } from "@/lib/task-domain";
import { buildTaskDrawerLink } from "@/lib/task-drawer-url";
import { BOARD_COLUMNS, canMoveCard, type BoardCard, type BoardColumnId } from "./board-model";
import styles from "./task-board.module.css";

const iconButton =
  "inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--ega-text-secondary)] hover:bg-[var(--ega-surface-hover)] hover:text-[color:var(--ega-text)] focus-visible:outline-2 focus-visible:outline-[var(--ega-focus-outline)] max-[761px]:h-9 max-[761px]:w-9";

function CardMeta({ card, commentCount }: { card: BoardCard; commentCount: number }) {
  const timeZone = useDisplayTimezone();
  const task = card.kind === "task" ? card.task : null;
  const done = card.kind === "task" && isTaskCompletedStatus(card.status);
  const schedule = task && !done
    ? formatTaskScheduleSummary(task.scheduled_start_at, task.scheduled_end_at, task.planned_for_date, new Date(), timeZone)
    : null;
  const status = card.kind === "task" ? card.status : null;
  const urgent = !done && (task?.priority === "high" || task?.priority === "urgent") ? task.priority : null;
  const due = !done && task?.due_date ? task.due_date : null;
  if (!card.projectName && !schedule && !due && !urgent && !commentCount && status !== "blocked" && status !== "review") {
    return null;
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[color:var(--ega-text-secondary)]">
      {status === "blocked" ? <Badge tone="error" title={task?.blocked_reason ?? undefined}>Blocked</Badge> : null}
      {status === "review" ? <Badge tone="info">Review</Badge> : null}
      {urgent ? <Badge tone="warn">{urgent === "urgent" ? "Urgent" : "High"}</Badge> : null}
      {card.projectName ? <span className="min-w-0 truncate">{card.projectName}</span> : null}
      {schedule ? <span className="tabular-nums">{schedule}</span> : null}
      {due ? <TaskDueDateLabel dueDate={due} status={status} className="gap-1" /> : null}
      {commentCount ? (
        <span className="inline-flex items-center gap-1 tabular-nums">
          <MessageSquare className="h-3 w-3" aria-hidden="true" />
          {commentCount}<span className="sr-only"> comments</span>
        </span>
      ) : null}
    </div>
  );
}

function CardTitle({ card, children }: { card: BoardCard; children?: ReactNode }) {
  const done = card.kind === "task" && isTaskCompletedStatus(card.status);
  return (
    <span className={`min-w-0 flex-1 text-sm font-medium leading-snug [overflow-wrap:anywhere] ${
      done ? "text-[color:var(--ega-text-secondary)]" : "text-[color:var(--ega-text)]"}`}>
      {children ?? card.title}
    </span>
  );
}

/** The copy that follows the pointer. */
export function TaskBoardCardPreview({ card, column }: { card: BoardCard; column: BoardColumnId }) {
  return (
    <div className={`${styles.column} !bg-transparent !p-0`} data-column={column}>
      <div className={`${styles.card} ${styles.lifted}`}>
        <CardTitle card={card} />
        <CardMeta card={card} commentCount={0} />
      </div>
    </div>
  );
}

export type ProjectOption = { id: string; name: string };

function ProjectChoice({ projects, onChoose, onCancel }: {
  projects: ProjectOption[];
  onChoose: (project: ProjectOption) => void;
  onCancel: () => void;
}) {
  const [projectId, setProjectId] = useState("");
  const project = projects.find((option) => option.id === projectId);
  return (
    <form
      className="mt-2 grid gap-2"
      onSubmit={(event) => { event.preventDefault(); if (project) onChoose(project); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}
    >
      <label className="grid gap-1 text-xs text-[color:var(--ega-text-secondary)]">
        {projects.length ? "Which project is this for?" : "Create a project first, then move this card."}
        {projects.length ? (
          <select autoFocus value={projectId} onChange={(event) => setProjectId(event.target.value)}
            className="input-instrument h-8 px-2 text-sm">
            <option value="">Choose a project</option>
            {projects.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        ) : null}
      </label>
      <div className="flex gap-2">
        {projects.length ? <Button type="submit" size="sm" disabled={!project}>Add task</Button> : null}
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export type TaskBoardCardProps = {
  card: BoardCard;
  column: BoardColumnId;
  today: string;
  returnTo: string;
  commentCount: number;
  error: string | null;
  saving: boolean;
  /** Present while a dropped idea waits for its project. */
  projectChoice: { projects: ProjectOption[]; onChoose: (project: ProjectOption) => void; onCancel: () => void } | null;
  onMoveTo: (card: BoardCard, column: BoardColumnId) => void;
  onArchive: (card: BoardCard) => void;
};

export function TaskBoardCard({
  card, column, today, returnTo, commentCount, error, saving, projectChoice, onMoveTo, onArchive,
}: TaskBoardCardProps) {
  const locked = saving || Boolean(projectChoice);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.key,
    disabled: locked,
    // The board animates committed changes itself.
    animateLayoutChanges: (args) => args.isSorting && defaultAnimateLayoutChanges(args),
    transition: { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" },
  });
  // The card holds links and buttons, so it stays a list item, not a button.
  // While a card waits for its project only dragging is off, not its controls.
  const dragAttributes = { ...attributes, role: undefined, "aria-disabled": undefined };
  const targets = BOARD_COLUMNS.filter(({ id }) => id !== column && canMoveCard(card, column, id));
  const resumable = card.kind === "task" && (card.status === "blocked" || card.status === "review");
  const open = card.kind === "task" && column !== "done";

  return (
    <li
      ref={setNodeRef}
      id={card.kind === "task" ? `task-${card.id}` : `idea-${card.id}`}
      data-card-key={card.key}
      data-dragging={isDragging || undefined}
      data-saving={saving || undefined}
      data-testid={`board-card-${card.id}`}
      className={styles.card}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...dragAttributes}
      {...listeners}
      aria-roledescription="draggable card"
      aria-label={card.title}
    >
      <div className="flex items-start gap-1">
        <CardTitle card={card}>
          {card.kind === "task" && card.task ? (
            <Link href={buildTaskDrawerLink(returnTo, card.id)} scroll={false} draggable={false}
              className="block hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ega-focus-outline)]"
              data-testid={`task-details-open-${card.id}`}>
              {card.title}
            </Link>
          ) : null}
        </CardTitle>
        {locked ? null : (
          <div className={styles.actions}>
            {open ? (
              <form action={switchTimerAction}>
                <input type="hidden" name="taskId" value={card.id} />
                <input type="hidden" name="returnTo" value={returnTo} />
                <button type="submit" className={iconButton} aria-label={`Start timer for ${card.title}`} title="Start timer">
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </form>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger className={iconButton} aria-label={`More actions for ${card.title}`} title="More">
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {resumable ? (
                  <DropdownMenuItem onSelect={() => onMoveTo(card, "in_progress")}>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /> Resume work
                  </DropdownMenuItem>
                ) : null}
                {targets.map(({ id, label }) => (
                  <DropdownMenuItem key={id} onSelect={() => onMoveTo(card, id)}>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /> Move to {label}
                  </DropdownMenuItem>
                ))}
                {open && card.task?.planned_for_date !== today ? (
                  <DropdownMenuItem onSelect={() => {
                    const data = new FormData();
                    data.set("taskId", card.id);
                    data.set("returnTo", returnTo);
                    void planTaskForTodayAction(data);
                  }}>
                    <Sun className="h-3.5 w-3.5" aria-hidden="true" /> Plan today
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onArchive(card)}>
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Archive
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      {card.kind === "idea" && card.body ? (
        <p className="mt-1 line-clamp-2 text-xs text-[color:var(--ega-text-secondary)]">{card.body}</p>
      ) : null}
      <CardMeta card={card} commentCount={commentCount} />
      {projectChoice ? <ProjectChoice {...projectChoice} /> : null}
      {error ? <p role="alert" className="mt-1 text-xs text-[color:var(--status-overdue)]">{error}</p> : null}
    </li>
  );
}
