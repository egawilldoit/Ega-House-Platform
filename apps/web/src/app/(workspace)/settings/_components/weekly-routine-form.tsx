"use client";

import { useActionState, useId } from "react";
import type { RoutineBlock, RoutineFields } from "@ega/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { updateWeeklyRoutineAction } from "../_actions/weekly-routine-actions";

type ScopeOption = { id: string; name: string };

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function WeeklyRoutineForm({
  block, areas, projects, position,
}: {
  block?: RoutineBlock;
  areas: ScopeOption[];
  projects: ScopeOption[];
  position: number;
}) {
  const [state, action, pending] = useActionState(updateWeeklyRoutineAction, { message: "" });
  const formId = useId();
  function feedback(field: keyof RoutineFields) {
    const error = state.fieldErrors?.[field];
    return error ? <span id={`${formId}-${field}`} className="text-sm text-destructive">{error}</span> : null;
  }

  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium">
        {block ? `${block.title} · ${block.startLocalTime}–${block.endLocalTime}${block.enabled ? "" : " · Disabled"}` : "Add routine block"}
      </summary>
      <form action={action} className="mt-3 flex flex-col gap-3">
        {block ? <input type="hidden" name="id" value={block.id} /> : null}
        <label className="grid gap-1">
          Title
          <Input name="title" defaultValue={block?.title} required aria-describedby={`${formId}-title`} />
          {feedback("title")}
        </label>
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1">Weekdays</legend>
          {weekdays.map((day, index) => (
            <label key={day} className="flex items-center gap-1">
              <input type="checkbox" name="weekdays" value={index + 1} defaultChecked={block?.weekdays.includes(index + 1)} />
              {day}
            </label>
          ))}
          {feedback("weekdays")}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            Starts
            <Input name="startLocalTime" type="time" defaultValue={block?.startLocalTime ?? "09:00"} required />
            {feedback("startLocalTime")}
          </label>
          <label className="grid gap-1">
            Ends
            <Input name="endLocalTime" type="time" defaultValue={block?.endLocalTime ?? "10:00"} required />
            {feedback("endLocalTime")}
          </label>
          <label className="grid gap-1">
            Kind
            <select className="rounded-md border bg-background px-2" name="kind" defaultValue={block?.kind ?? "core"}>
              <option value="core">Core</option>
              <option value="optional">Optional</option>
              <option value="break">Break</option>
            </select>
            {feedback("kind")}
          </label>
          <label className="grid gap-1">
            Budget (minutes)
            <Input name="budgetMinutes" type="number" min="0" max="2147483647" defaultValue={block?.budgetMinutes ?? 60} required />
            {feedback("budgetMinutes")}
          </label>
          <label className="grid gap-1">
            Area
            <select className="rounded-md border bg-background px-2" name="areaId" defaultValue={block?.areaId ?? ""}>
              <option value="">Any area</option>
              {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
            </select>
            {feedback("areaId")}
          </label>
          <label className="grid gap-1">
            Project
            <select className="rounded-md border bg-background px-2" name="projectId" defaultValue={block?.projectId ?? ""}>
              <option value="">Any project</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
            {feedback("projectId")}
          </label>
          <label className="grid gap-1">
            Sort order
            <Input name="sortOrder" type="number" min="0" max="2147483647" defaultValue={block?.sortOrder ?? position} required />
            {feedback("sortOrder")}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="enabled" defaultChecked={block?.enabled ?? true} />
            Enabled
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending}>{block ? "Save block" : "Add block"}</Button>
          {block ? (
            <Button type="submit" name="operation" value="delete" variant="ghost" formNoValidate disabled={pending}>
              Delete block
            </Button>
          ) : null}
          {state.message ? <p role={state.saved ? "status" : "alert"}>{state.message}</p> : null}
        </div>
      </form>
    </details>
  );
}
