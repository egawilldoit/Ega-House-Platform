import { describe, expect, it } from "vitest";

import type { IdeaNote } from "@/lib/services/idea-note-service";
import type { NormalizedTaskRow } from "@/lib/services/task-read-service";
import { applyBoardChange, buildBoard, canMoveCard, findCard, neighboursOf, placeCard } from "./board-model";

const task = (id: string, status: string, rank: string, extra: Partial<NormalizedTaskRow> = {}) =>
  ({ id, title: id, status, board_rank: rank, project_id: "p", projects: { name: "P" }, completed_at: null, ...extra }) as NormalizedTaskRow;
const idea = (id: string, projectId: string | null = null) =>
  ({ id, title: id, body: null, project_id: projectId, projects: null }) as IdeaNote;

const board = buildBoard({
  tasks: [
    task("b", "todo", "2"), task("a", "todo", "1"), task("c", "todo", "3"),
    // Same rank as "a" and as each other: ranks only mean something per status.
    task("blocked", "blocked", "1"), task("doing", "in_progress", "1"), task("review", "review", "1"),
  ],
  recentDone: [
    task("old", "done", "1", { completed_at: "2026-12-20T00:00:00Z" }),
    task("new", "done", "2", { completed_at: "2026-12-23T00:00:00Z" }),
  ],
  ideas: [idea("i")],
});
const ids = (column: keyof typeof board, state = board) => state[column].map((card) => card.id);
const card = (key: string) => findCard(board, key)!.card;

describe("board model", () => {
  it("groups by column, ordered by rank inside each status and newest first in Done", () => {
    expect(ids("backlog")).toEqual(["i"]);
    expect(ids("todo")).toEqual(["a", "b", "c"]);
    expect(ids("in_progress")).toEqual(["doing", "review", "blocked"]);
    expect(ids("done")).toEqual(["new", "old"]);
  });

  it("allows only moves the task lifecycle accepts", () => {
    expect(canMoveCard(card("task:a"), "todo", "done")).toBe(true);
    expect(canMoveCard(card("task:a"), "todo", "backlog")).toBe(false);
    expect(canMoveCard(card("task:new"), "done", "in_progress")).toBe(false);
    expect(canMoveCard(card("task:new"), "done", "todo")).toBe(true);
    expect(canMoveCard(card("idea:i"), "backlog", "in_progress")).toBe(true);
  });

  it("reorders and sends the neighbours at the new position", () => {
    const placed = placeCard(board, "task:a", "todo", 1);
    expect(ids("todo", placed)).toEqual(["b", "a", "c"]);
    expect(neighboursOf(placed, "task:a")).toEqual({
      beforeTaskId: "b", afterTaskId: "c", expectedBeforeRank: "2", expectedAfterRank: "3",
    });
  });

  it("leaves out a neighbour that is still saving", () => {
    const placed = placeCard(board, "task:a", "todo", 1);
    expect(neighboursOf(placed, "task:a", new Set(["task:c"]))).toMatchObject({
      beforeTaskId: "b", afterTaskId: null, expectedAfterRank: null,
    });
  });

  it("keeps In progress sections and never uses another status as a neighbour", () => {
    const placed = placeCard(board, "task:a", "in_progress", 3);
    expect(ids("in_progress", placed)).toEqual(["doing", "a", "review", "blocked"]);
    expect(findCard(placed, "task:a")!.card).toMatchObject({ status: "in_progress" });
    expect(neighboursOf(placed, "task:a")).toMatchObject({ beforeTaskId: "doing", afterTaskId: null });
    const same = placeCard(board, "task:blocked", "in_progress", 0);
    expect(ids("in_progress", same)).toEqual(["doing", "review", "blocked"]);
    expect(findCard(same, "task:blocked")!.card).toMatchObject({ status: "blocked" });
  });

  it("puts finished cards on top without an order to save", () => {
    const placed = placeCard(board, "task:a", "done", 2);
    expect(ids("done", placed)).toEqual(["a", "new", "old"]);
    expect(neighboursOf(placed, "task:a")).toMatchObject({ beforeTaskId: null, afterTaskId: null });
  });

  it("resumes a blocked card at the end of active work", () => {
    const next = applyBoardChange(board, { type: "resume", key: "task:blocked" });
    expect(ids("in_progress", next)).toEqual(["doing", "blocked", "review"]);
    expect(findCard(next, "task:blocked")!.card).toMatchObject({ status: "in_progress" });
  });

  it("applies the chosen project to a moved idea", () => {
    const next = applyBoardChange(board, { type: "move", key: "idea:i", to: "todo", index: 1, project: { id: "x", name: "X" } });
    expect(ids("todo", next)).toEqual(["a", "i", "b", "c"]);
    expect(findCard(next, "idea:i")!.card).toMatchObject({ projectId: "x", projectName: "X" });
    expect(neighboursOf(next, "idea:i")).toMatchObject({ beforeTaskId: "a", afterTaskId: "b" });
  });
});
