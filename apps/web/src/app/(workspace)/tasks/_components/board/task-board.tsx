"use client";

import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, closestCorners,
  defaultDropAnimationSideEffects, pointerWithin, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragOverEvent, type DropAnimation,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useMemo, useOptimistic, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";

import {
  bulkTaskArchiveAction, createTaskAction, moveTaskOnBoardAction,
} from "@/app/(workspace)/tasks/actions";
import { archiveTaskInboxItemAction, captureTaskInboxAction, moveIdeaOnBoardAction } from "@/app/(workspace)/tasks/inbox-actions";
import { useToastQueue } from "@/components/ui/toast-provider";
import { useUndoToast } from "@/components/ui/use-undo-toast";
import type { TasksPageModel } from "../../_lib/tasks-page-model";
import {
  BOARD_COLUMNS, COLUMN_KEY_PREFIX, applyBoardChange, buildBoard, canMoveCard, columnKey, findCard,
  isColumnOrdered, neighboursOf, placeCard,
  type BoardCard, type BoardChange, type BoardColumnId, type BoardState,
} from "./board-model";
import { TaskBoardCard, TaskBoardCardPreview, type ProjectOption } from "./task-board-card";
import { TaskBoardComposer } from "./task-board-composer";
import { useBoardMotion } from "./use-board-motion";
import styles from "./task-board.module.css";

const DROP_ANIMATION: DropAnimation = {
  duration: 200,
  easing: "cubic-bezier(0.2, 0, 0, 1)",
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0.3" } } }),
};
const SAVE_ERROR = "Couldn't save that change. Check your connection and try again.";
const noShift = () => null;
const labelOf = (column: BoardColumnId) => BOARD_COLUMNS.find(({ id }) => id === column)!.label;

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
function usePrefersReducedMotion() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia?.(REDUCED_MOTION);
      query?.addEventListener("change", notify);
      return () => query?.removeEventListener("change", notify);
    },
    () => window.matchMedia?.(REDUCED_MOTION).matches ?? false,
    () => false,
  );
}

const subscribeNever = () => () => {};
/** False during server render and hydration, when there is no body to portal to. */
function useIsClient() {
  return useSyncExternalStore(subscribeNever, () => true, () => false);
}

/** Pointer: the column under the cursor wins, then its nearest card. */
const detectCollision: CollisionDetection = (args) => {
  if (!args.pointerCoordinates) return closestCorners(args);
  const isColumn = (id: unknown) => String(id).startsWith(COLUMN_KEY_PREFIX);
  const column = pointerWithin({
    ...args, droppableContainers: args.droppableContainers.filter(({ id }) => isColumn(id)),
  })[0];
  if (!column) return [];
  const cards = args.droppableContainers.filter(({ id, data }) =>
    !isColumn(id) && data.current?.sortable?.containerId === column.id);
  const nearest = cards.length ? closestCenter({ ...args, droppableContainers: cards }) : [];
  return nearest.length ? nearest : [column];
};

function BoardColumn({ id, cards, over, blocked, children, footer }: {
  id: BoardColumnId; cards: BoardCard[]; over: boolean; blocked: boolean; children: ReactNode; footer: ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: columnKey(id) });
  return (
    <section ref={setNodeRef} className={styles.column} data-column={id} data-over={over || undefined}
      data-blocked={blocked || undefined} aria-label={`${labelOf(id)}, ${cards.length} cards`} data-testid={`board-column-${id}`}>
      <h2 className="flex items-center gap-2 px-1 pt-0.5">
        <span className={styles.heading}><span className={styles.dot} aria-hidden="true" />{labelOf(id)}</span>
        <span className="text-xs tabular-nums text-[color:var(--ega-text-secondary)]">{cards.length}</span>
      </h2>
      <SortableContext id={columnKey(id)} items={cards.map(({ key }) => key)}
        strategy={isColumnOrdered(id) ? verticalListSortingStrategy : noShift}>
        <ul className={styles.cards}>{children}</ul>
      </SortableContext>
      {footer}
    </section>
  );
}

type Placement = { key: string; to: BoardColumnId; index: number };
type Drag = { key: string; columns: BoardState; over: BoardColumnId | null };

export function TaskBoard({ model, completedHref }: { model: TasksPageModel; completedHref: string }) {
  const { tasks, recentDone, inboxIdeas, inboxProjects, returnPath, parsed } = model;
  const commentCounts: Record<string, number | undefined> = model.commentCounts;
  const router = useRouter();
  const { show } = useToastQueue();
  const { showUndo } = useUndoToast();
  const [, startTransition] = useTransition();
  const saved = useMemo(() => buildBoard({ tasks, recentDone, ideas: inboxIdeas }), [tasks, recentDone, inboxIdeas]);
  const [board, applyOptimistic] = useOptimistic(saved, applyBoardChange);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  // An idea dropped without a project stays where it landed until one is chosen.
  const [choosing, setChoosing] = useState<Placement | null>(null);
  const [lastProjectId, setLastProjectId] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const newCardId = useRef(0);
  const reducedMotion = usePrefersReducedMotion();
  const isClient = useIsClient();

  const columns = drag?.columns ?? (choosing ? placeCard(board, choosing.key, choosing.to, choosing.index) : board);
  const dragged = drag ? findCard(board, drag.key) : null;
  useBoardMotion(boardRef, Boolean(drag));

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Hold to drag, so a swipe still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  /** Show the change now, save it, and let the board slide back if it fails. */
  function save(key: string, change: BoardChange, request: () => Promise<string | null>) {
    return new Promise<string | null>((resolve) => {
      setSaving((current) => new Set(current).add(key));
      startTransition(async () => {
        applyOptimistic(change);
        let error: string | null;
        try {
          error = await request();
        } catch {
          error = SAVE_ERROR;
        }
        if (error) router.refresh();
        setSaving((current) => new Set([...current].filter((entry) => entry !== key)));
        resolve(error);
      });
    });
  }

  function commitMove({ key, to, index }: Placement, project?: ProjectOption) {
    const from = findCard(board, key);
    if (!from) return;
    const { card } = from;
    const placed = placeCard(board, key, to, index);
    const position = neighboursOf(placed, key, saving);

    if (card.kind === "idea") {
      const target = project ?? (card.projectId ? { id: card.projectId, name: card.projectName ?? "" } : null);
      if (!target) {
        setChoosing({ key, to, index });
        return;
      }
      setChoosing(null);
      setLastProjectId(target.id);
      void save(key, { type: "move", key, to, index, project: target }, async () => {
        const result = await moveIdeaOnBoardAction({ ideaId: card.id, projectId: target.id, toStatus: to, ...position });
        if (result.ok && result.warning) show({ message: result.warning, tone: "error" });
        return result.ok ? null : result.message;
      }).then((error) => { if (error) show({ message: error, tone: "error" }); });
      return;
    }

    const status = findCard(placed, key)!.card;
    void save(key, { type: "move", key, to, index }, async () => {
      const result = await moveTaskOnBoardAction({
        taskId: card.id,
        toStatus: status.kind === "task" ? status.status : to,
        expectedUpdatedAt: card.task?.updated_at ?? null,
        ...position,
      });
      return result.ok ? null : result.message;
    }).then((error) => { if (error) show({ message: error, tone: "error" }); });
  }

  function moveTo(card: BoardCard, to: BoardColumnId) {
    if (card.kind === "task" && findCard(board, card.key)?.column === to) {
      // Resume: leave Review/Blocked inside the shared In progress column.
      void save(card.key, { type: "resume", key: card.key }, async () => {
        const result = await moveTaskOnBoardAction({
          taskId: card.id, toStatus: to, expectedUpdatedAt: card.task?.updated_at ?? null,
        });
        return result.ok ? null : result.message;
      }).then((error) => { if (error) show({ message: error, tone: "error" }); });
      return;
    }
    commitMove({ key: card.key, to, index: board[to].length });
  }

  function archive(card: BoardCard) {
    void save(card.key, { type: "remove", key: card.key }, async () => {
      if (card.kind === "idea") {
        const data = new FormData();
        data.set("id", card.id);
        const result = await archiveTaskInboxItemAction({ error: null, success: null }, data);
        if (!result.error) show({ message: "Idea archived.", tone: "success" });
        return result.error;
      }
      const result = await bulkTaskArchiveAction({ taskIds: [card.id], archived: true, returnTo: returnPath });
      if (result.applied === 0) return result.errorMessage ?? "Unable to archive this task.";
      showUndo({
        message: "Task archived.",
        undo: async () => {
          const restored = await bulkTaskArchiveAction({ taskIds: [card.id], archived: false, returnTo: returnPath });
          return restored.applied === 1 ? "success" : "failure";
        },
      });
      return null;
    }).then((error) => { if (error) show({ message: error, tone: "error" }); });
  }

  function add(column: BoardColumnId, title: string, project: ProjectOption | null) {
    const id = `new-${(newCardId.current += 1)}`;
    const base = { key: id, id, title, projectId: project?.id ?? null, projectName: project?.name ?? null };
    const card: BoardCard = column === "backlog"
      ? { ...base, kind: "idea", body: null }
      : { ...base, kind: "task", status: column, task: null };
    if (project) setLastProjectId(project.id);
    return save(id, { type: "add", to: column, card }, async () => {
      if (!project) return (await captureTaskInboxAction(title)).error;
      const data = new FormData();
      data.set("title", title);
      data.set("projectId", project.id);
      data.set("status", column);
      data.set("returnTo", returnPath);
      return (await createTaskAction({ error: null, success: null, values: {} } as Parameters<typeof createTaskAction>[0], data)).error;
    });
  }

  function overColumn(state: BoardState, id: unknown): BoardColumnId | null {
    const key = String(id);
    if (key.startsWith(COLUMN_KEY_PREFIX)) return key.slice(COLUMN_KEY_PREFIX.length) as BoardColumnId;
    return findCard(state, key)?.column ?? null;
  }

  function handleDragOver({ active, over }: DragOverEvent) {
    if (!drag || !dragged) return;
    const to = over ? overColumn(drag.columns, over.id) : null;
    const current = findCard(drag.columns, drag.key)?.column;
    if (!over || !to || to === dragged.column || !canMoveCard(dragged.card, dragged.column, to)) {
      if (current !== dragged.column || drag.over !== to) setDrag({ ...drag, columns: board, over: to });
      return;
    }
    // Inside the target column the sortable list handles the rest.
    if (current === to) {
      if (drag.over !== to) setDrag({ ...drag, over: to });
      return;
    }
    const target = findCard(drag.columns, String(over.id));
    const moving = active.rect.current.translated;
    const below = Boolean(target && moving && moving.top + moving.height / 2 > over.rect.top + over.rect.height / 2);
    const index = target ? target.index + (below ? 1 : 0) : drag.columns[to].length;
    setDrag({ ...drag, columns: placeCard(board, drag.key, to, index), over: to });
  }

  function handleDragEnd({ over }: DragEndEvent) {
    const finished = drag;
    setDrag(null);
    if (!finished || !dragged || !over) return;
    const to = overColumn(finished.columns, over.id);
    if (!to) return;
    if (!canMoveCard(dragged.card, dragged.column, to)) {
      show({
        message: to === "backlog"
          ? "Backlog is for new ideas. Use To do for tasks you're not working on yet."
          : `Move this card to To do before ${labelOf(to)}.`,
      });
      return;
    }
    const target = findCard(finished.columns, String(over.id));
    const index = target?.index ?? findCard(finished.columns, finished.key)?.index ?? 0;
    const placed = findCard(placeCard(board, finished.key, to, index), finished.key);
    if (!placed || (placed.column === dragged.column && placed.index === dragged.index)) return;
    commitMove({ key: finished.key, to, index: placed.index });
  }

  const titleOf = (id: unknown) => findCard(board, String(id))?.card.title ?? "Card";
  const announceOver = (id: unknown) => {
    const column = overColumn(columns, id);
    return column ? `over ${labelOf(column)}` : "not over a column";
  };
  const defaultProjectId = parsed.projectParam ?? lastProjectId ??
    [...board.in_progress, ...board.todo].find(({ projectId }) => projectId)?.projectId ?? null;

  return (
    <DndContext
      id="task-board"
      sensors={sensors}
      collisionDetection={detectCollision}
      accessibility={{
        screenReaderInstructions: {
          draggable: "Press Space to pick up this card, arrow keys to move it, Space to drop it, Escape to cancel. The More menu also moves cards.",
        },
        announcements: {
          onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
          onDragOver: ({ active, over }) => `${titleOf(active.id)} is ${over ? announceOver(over.id) : "not over a column"}.`,
          onDragEnd: ({ active, over }) => `Dropped ${titleOf(active.id)} ${over ? announceOver(over.id) : "outside the board"}.`,
          onDragCancel: ({ active }) => `${titleOf(active.id)} was put back.`,
        },
      }}
      onDragStart={({ active }) => { setChoosing(null); setDrag({ key: String(active.id), columns: board, over: null }); }}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDrag(null)}
    >
      <div ref={boardRef} className={styles.board} data-dragging={drag ? "true" : undefined} data-testid="task-board">
        {BOARD_COLUMNS.map(({ id, label }) => (
          <BoardColumn key={id} id={id} cards={columns[id]}
            over={Boolean(dragged && drag?.over === id && canMoveCard(dragged.card, dragged.column, id))}
            blocked={Boolean(dragged && !canMoveCard(dragged.card, dragged.column, id))}
            footer={
              <>
                <TaskBoardComposer column={id} label={label} projects={inboxProjects}
                  defaultProjectId={defaultProjectId} onAdd={(title, project) => add(id, title, project)} />
                {id === "done" ? (
                  <Link href={completedHref} className="mt-1 block px-3 py-1.5 text-xs text-[color:var(--ega-text-secondary)] hover:text-[color:var(--ega-text)] hover:underline">
                    Last 7 days · See all
                  </Link>
                ) : null}
              </>
            }>
            {columns[id].map((card) => (
              <TaskBoardCard key={card.key} card={card} column={id} returnTo={returnPath} today={model.ownerToday}
                commentCount={commentCounts[card.id] ?? 0}
                error={parsed.taskUpdateTaskId === card.id ? parsed.taskUpdateError : null}
                saving={saving.has(card.key)}
                projectChoice={choosing?.key === card.key
                  ? { projects: inboxProjects, onChoose: (project) => commitMove(choosing, project), onCancel: () => setChoosing(null) }
                  : null}
                onMoveTo={moveTo} onArchive={archive} />
            ))}
          </BoardColumn>
        ))}
      </div>
      {/* On the body: an animated ancestor would offset the fixed overlay from the pointer. */}
      {isClient ? createPortal(
        <DragOverlay dropAnimation={reducedMotion ? null : DROP_ANIMATION}>
          {drag && dragged ? (
            <TaskBoardCardPreview card={dragged.card} column={findCard(drag.columns, drag.key)?.column ?? dragged.column} />
          ) : null}
        </DragOverlay>,
        document.body,
      ) : null}
    </DndContext>
  );
}
