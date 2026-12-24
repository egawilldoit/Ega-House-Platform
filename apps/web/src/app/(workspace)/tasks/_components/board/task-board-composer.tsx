"use client";

import { Plus } from "lucide-react";
import { useRef, useState } from "react";

import type { BoardColumnId } from "./board-model";
import type { ProjectOption } from "./task-board-card";
import styles from "./task-board.module.css";

/** "+ New": type a title, press Enter, keep typing. */
export function TaskBoardComposer({ column, label, projects, defaultProjectId, onAdd }: {
  column: BoardColumnId;
  label: string;
  projects: ProjectOption[];
  defaultProjectId: string | null;
  /** Resolves to an error message, or null once saved. */
  onAdd: (title: string, project: ProjectOption | null) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [chosenProjectId, setChosenProjectId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const needsProject = column !== "backlog";
  const project = projects.find(({ id }) => id === (chosenProjectId ?? defaultProjectId)) ?? null;

  if (!open) {
    return (
      <button type="button" className={styles.add} onClick={() => setOpen(true)}
        aria-label={`New card in ${label}`} data-testid={`board-add-${column}`}>
        <Plus className="h-4 w-4" aria-hidden="true" /> New
      </button>
    );
  }

  async function submit() {
    const value = title.trim();
    if (!value) return;
    if (needsProject && !project) {
      setError(projects.length ? "Choose a project." : "Create a project first.");
      return;
    }
    setTitle("");
    setError(null);
    const message = await onAdd(value, needsProject ? project : null);
    if (message) {
      setError(message);
      // Give the text back unless something new was typed meanwhile.
      setTitle((current) => current || value);
    }
  }

  return (
    <form
      ref={formRef}
      className="grid gap-2 rounded-[var(--radius-md)] border border-[var(--ega-border-strong)] bg-[var(--ega-surface)] p-2.5"
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
      onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
      onBlur={(event) => {
        if (!title.trim() && !error && !formRef.current?.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)}
        placeholder="Type a title, press Enter" aria-label={`New card title in ${label}`} autoComplete="off"
        className="w-full bg-transparent text-sm text-[color:var(--ega-text)] outline-none placeholder:text-[color:var(--ega-text-tertiary)] max-[761px]:text-base" />
      {needsProject && projects.length ? (
        <select aria-label="Project" value={project?.id ?? ""} onChange={(event) => { setChosenProjectId(event.target.value); setError(null); }}
          className="input-instrument h-7 px-2 text-xs">
          <option value="">Choose a project</option>
          {projects.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      ) : null}
      {error ? <p role="alert" className="text-xs text-[color:var(--status-overdue)]">{error}</p> : null}
    </form>
  );
}
