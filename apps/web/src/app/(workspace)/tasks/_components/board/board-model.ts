import { isTaskStatusTransitionAllowed, type TaskStatus } from "@ega/domain";

import { isTaskCompletedStatus } from "@/lib/task-domain";
import type { NormalizedTaskRow } from "@/lib/services/task-read-service";
import type { IdeaNote } from "@/lib/services/idea-note-service";
import type { MoveTaskOnBoardInput } from "@/lib/services/task-board-service";

export const BOARD_COLUMNS = [
  { id: "backlog", label: "Backlog" },
  { id: "todo", label: "To do" },
  { id: "in_progress", label: "In progress" },
  { id: "done", label: "Done" },
] as const;

export type BoardColumnId = (typeof BOARD_COLUMNS)[number]["id"];

type BoardCardBase = {
  /** Unique across ideas and tasks; also the drag id. */
  key: string;
  id: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
};

export type BoardTaskCard = BoardCardBase & {
  kind: "task";
  status: string;
  /** Null for a card that only exists optimistically. */
  task: NormalizedTaskRow | null;
};

export type BoardIdeaCard = BoardCardBase & {
  kind: "idea";
  body: string | null;
};

export type BoardCard = BoardTaskCard | BoardIdeaCard;
export type BoardState = Record<BoardColumnId, BoardCard[]>;

export const COLUMN_KEY_PREFIX = "column:";
export const columnKey = (id: BoardColumnId) => `${COLUMN_KEY_PREFIX}${id}`;

/** Review and Blocked are work in flight: they show as a tag, not a column. */
const IN_PROGRESS_SECTIONS = ["in_progress", "review", "blocked"];

export function columnForStatus(status: string): BoardColumnId | null {
  if (status === "todo") return "todo";
  if (IN_PROGRESS_SECTIONS.includes(status)) return "in_progress";
  return isTaskCompletedStatus(status) ? "done" : null;
}

function byBoardRank(a: NormalizedTaskRow, b: NormalizedTaskRow) {
  // `board_rank` uses the C collation, so compare code units, not locale order.
  const left = a.board_rank ?? "~";
  const right = b.board_rank ?? "~";
  if (left !== right) return left < right ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

export function taskToCard(task: NormalizedTaskRow): BoardTaskCard {
  return {
    key: `task:${task.id}`,
    kind: "task",
    id: task.id,
    title: task.title,
    status: task.status,
    projectId: task.project_id,
    projectName: task.projects?.name ?? null,
    task,
  };
}

export function ideaToCard(idea: IdeaNote): BoardIdeaCard {
  return {
    key: `idea:${idea.id}`,
    kind: "idea",
    id: idea.id,
    title: idea.title,
    body: idea.body,
    projectId: idea.project_id,
    projectName: idea.projects?.name ?? null,
  };
}

export function buildBoard(input: {
  tasks: readonly NormalizedTaskRow[];
  recentDone: readonly NormalizedTaskRow[];
  ideas: readonly IdeaNote[];
}): BoardState {
  const board: BoardState = { backlog: input.ideas.map(ideaToCard), todo: [], in_progress: [], done: [] };
  const ranked = [...input.tasks].sort(byBoardRank);
  board.todo = ranked.filter((task) => task.status === "todo").map(taskToCard);
  // Ranks are only comparable within one status, so each status keeps its own
  // section inside the shared column.
  board.in_progress = IN_PROGRESS_SECTIONS.flatMap((status) =>
    ranked.filter((task) => task.status === status).map(taskToCard),
  );
  board.done = [...input.recentDone]
    .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? "") || (a.id < b.id ? -1 : 1))
    .map(taskToCard);
  return board;
}

export function findCard(board: BoardState, key: string) {
  for (const { id } of BOARD_COLUMNS) {
    const index = board[id].findIndex((card) => card.key === key);
    if (index !== -1) return { column: id, index, card: board[id][index]! };
  }
  return null;
}

/** Only To do and In progress have an order the owner controls. */
export function isColumnOrdered(column: BoardColumnId) {
  return column === "todo" || column === "in_progress";
}

export function canMoveCard(card: BoardCard, from: BoardColumnId, to: BoardColumnId) {
  if (from === to) return true;
  // A task cannot turn back into a captured idea.
  if (to === "backlog") return false;
  return card.kind === "idea" || isTaskStatusTransitionAllowed(card.status, to);
}

/**
 * Put a card at `index` of `to` (index counted without the card itself).
 * In progress keeps its status sections, so the index is clamped to the card's
 * own section; Done is newest first, so a finished card always goes on top.
 */
export function placeCard(board: BoardState, key: string, to: BoardColumnId, index: number): BoardState {
  const found = findCard(board, key);
  if (!found) return board;
  if (found.column === to && !isColumnOrdered(to)) return board;

  let card = found.card;
  if (card.kind === "task" && found.column !== to) card = { ...card, status: to };

  const rest = board[to].filter((entry) => entry.key !== key);
  let position = Math.max(0, Math.min(rest.length, index));
  if (to === "done") position = 0;
  if (to === "in_progress") {
    const sectionOf = (entry: BoardCard) =>
      entry.kind === "task" ? Math.max(0, IN_PROGRESS_SECTIONS.indexOf(entry.status)) : 0;
    const section = sectionOf(card);
    const start = rest.filter((entry) => sectionOf(entry) < section).length;
    const end = rest.filter((entry) => sectionOf(entry) <= section).length;
    position = Math.max(start, Math.min(end, position));
  }

  return {
    ...board,
    [found.column]: board[found.column].filter((entry) => entry.key !== key),
    [to]: [...rest.slice(0, position), card, ...rest.slice(position)],
  };
}

export type BoardNeighbours = Pick<
  MoveTaskOnBoardInput,
  "beforeTaskId" | "afterTaskId" | "expectedBeforeRank" | "expectedAfterRank"
>;

/**
 * Neighbours that pin a placed card's saved order. A neighbour whose own move
 * is still saving has no known rank, so it is left out: the server then uses
 * the column's stored order on that side.
 */
export function neighboursOf(
  placed: BoardState,
  key: string,
  saving: ReadonlySet<string> = new Set(),
): BoardNeighbours {
  const none = { beforeTaskId: null, afterTaskId: null, expectedBeforeRank: null, expectedAfterRank: null };
  const found = findCard(placed, key);
  if (!found || !isColumnOrdered(found.column)) return none;

  const status: TaskStatus | string = found.card.kind === "task" ? found.card.status : found.column;
  const rankedTask = (card: BoardCard | undefined) =>
    card?.kind === "task" && card.status === status && card.task?.board_rank && !saving.has(card.key)
      ? { id: card.id, rank: card.task.board_rank }
      : null;
  const before = rankedTask(placed[found.column][found.index - 1]);
  const after = rankedTask(placed[found.column][found.index + 1]);
  return {
    beforeTaskId: before?.id ?? null,
    afterTaskId: after?.id ?? null,
    expectedBeforeRank: before?.rank ?? null,
    expectedAfterRank: after?.rank ?? null,
  };
}

export type BoardChange =
  | { type: "move"; key: string; to: BoardColumnId; index: number; project?: { id: string; name: string } }
  | { type: "add"; to: BoardColumnId; card: BoardCard }
  | { type: "remove"; key: string }
  /** Blocked/Review back to active work, inside the same column. */
  | { type: "resume"; key: string };

export function applyBoardChange(board: BoardState, change: BoardChange): BoardState {
  if (change.type === "add") {
    return {
      ...board,
      [change.to]: change.to === "backlog" || change.to === "done"
        ? [change.card, ...board[change.to]]
        : [...board[change.to], change.card],
    };
  }
  const found = findCard(board, change.key);
  if (!found) return board;
  if (change.type === "remove") {
    return { ...board, [found.column]: board[found.column].filter((card) => card.key !== change.key) };
  }
  if (change.type === "resume") {
    const resumed = board.in_progress.map((card) =>
      card.key === change.key && card.kind === "task" ? { ...card, status: "in_progress" } : card);
    return placeCard({ ...board, in_progress: resumed }, change.key, "in_progress", resumed.length);
  }
  const placed = placeCard(board, change.key, change.to, change.index);
  if (!change.project) return placed;
  const { id, name } = change.project;
  return {
    ...placed,
    [change.to]: placed[change.to].map((card) =>
      card.key === change.key ? { ...card, projectId: id, projectName: name } : card),
  };
}
