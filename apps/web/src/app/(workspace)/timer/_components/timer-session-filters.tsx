"use client";

import Link from "next/link";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { TimerHistoryView } from "../_lib/session-history";

type TimerSessionFiltersProps = {
  project: string | null;
  /** Current view, carried through the GET form so filtering keeps it. */
  historyView: TimerHistoryView;
  projects: string[];
};

/**
 * Session-history project filter over the server-loaded view.
 *
 * A plain GET form keeps the URL as the only filter state, matching the Tasks
 * filter bar: selecting a value submits immediately, and Apply keeps the same
 * controls usable by keyboard and without client-side JavaScript. The view is
 * a hidden field because the switcher owns it; clearing only resets the project
 * and never silently drops the owner back to Today.
 */
export function TimerSessionFilters({
  project,
  historyView,
  projects,
}: TimerSessionFiltersProps) {
  return (
    <form
      action="/timer"
      method="get"
      role="search"
      aria-label="Filter session history"
      data-testid="timer-session-filters"
      className="flex flex-wrap items-end gap-2 border-b border-[var(--ega-divider)] px-[18px] py-3"
    >
      <input type="hidden" name="history" value={historyView} />

      <label className="flex flex-col gap-1 text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
        Project
        <select
          name="project"
          defaultValue={project ?? ""}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
          className="input-instrument h-8 min-w-36 px-2 text-[length:var(--text-meta-lg)]"
          data-testid="timer-session-filter-project"
        >
          <option value="">All projects</option>
          {projects.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>

      <Button type="submit" variant="secondary" size="sm" className="h-8 px-3">
        Apply
      </Button>
      <Link
        href={`/timer?history=${historyView}#recent-sessions`}
        className="inline-flex h-8 items-center gap-1 px-2 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)] underline-offset-2 hover:underline"
        aria-label="Clear the session project filter"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
        Clear
      </Link>
    </form>
  );
}
