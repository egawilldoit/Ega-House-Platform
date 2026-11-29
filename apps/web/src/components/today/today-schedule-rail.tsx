import type { DailyWorkBlock } from "@ega/domain";
import { CalendarClock, Plus } from "lucide-react";
import { addTodayMeetingAction, changeWorkBlockAction } from "@/app/(workspace)/today/work-block-actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { TodaySessionTaskPicker } from "./today-session-task-picker";

function formatWindow(block: DailyWorkBlock, timezone: string) {
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit" });
  return `${clock.format(new Date(block.startsAt))}–${clock.format(new Date(block.endsAt))}`;
}

export function WorkBlockAction({
  blockId, status, label, sessionId,
}: {
  blockId: string;
  status: "active" | "completed" | "skipped";
  label: string;
  sessionId?: string;
}) {
  return (
    <form action={changeWorkBlockAction}>
      <input type="hidden" name="blockId" value={blockId} />
      <input type="hidden" name="status" value={status} />
      {sessionId ? <input type="hidden" name="confirmedSessionId" value={sessionId} /> : null}
      <PendingSubmitButton type="submit" size="sm" variant="secondary">{label}</PendingSubmitButton>
    </form>
  );
}

export function TodayWorkBlockHeader({ block, timezone, runningSessionId }: {
  block: DailyWorkBlock;
  timezone: string;
  runningSessionId?: string;
}) {
  const work = block.kind !== "break";
  const kind = block.kind === "core" ? "Required" : block.kind === "optional" ? "Optional" : block.kind === "meeting" ? "Meeting" : "Break";
  return (
    <div className="mb-4 border-b border-[var(--tw-rule)] pb-4">
      <p className="row-meta">Now · {formatWindow(block, timezone)} · {kind}</p>
      <h2 className="mt-1 text-lg font-medium">{block.title}</h2>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {block.status === "planned" ? <WorkBlockAction blockId={block.id} status="active" label="Start session" /> : null}
        <WorkBlockAction blockId={block.id} status="completed" label={runningSessionId ? "Stop timer and finish" : "Finish early"} sessionId={runningSessionId} />
        <WorkBlockAction blockId={block.id} status="skipped" label={runningSessionId ? "Stop timer and skip" : "Skip session"} sessionId={runningSessionId} />
        {work ? <TodaySessionTaskPicker blockId={block.id} /> : null}
      </div>
    </div>
  );
}

export function getCurrentWorkBlock(blocks: DailyWorkBlock[], now: number) {
  return blocks.find((block) => block.status === "active")
    ?? blocks.find((block) => block.status === "planned" && Date.parse(block.startsAt) <= now && now < Date.parse(block.endsAt))
    ?? null;
}

export function TodayScheduleRail({ blocks, current, timezone, now }: {
  blocks: DailyWorkBlock[];
  current: DailyWorkBlock | null;
  timezone: string;
  now: number;
}) {
  const sorted = [...blocks].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.sortOrder - b.sortOrder);
  const next = sorted.find((block) => block.status === "planned" && block.id !== current?.id && Date.parse(block.startsAt) >= now);
  const eta = next ? Math.max(0, Math.ceil((Date.parse(next.startsAt) - now) / 60000)) : 0;
  return (
    <aside aria-label="Schedule" className="tw-schedule-rail grid min-w-0 gap-3">
      {next ? (
        <Card>
          <CardHeader>
            <CardTitle>Up next</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-medium">{next.title}</p>
            <p className="row-meta">{formatWindow(next, timezone)} · {next.budgetMinutes} min budget · in {eta} min</p>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><CalendarClock className="size-4" aria-hidden /> Schedule</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <ol className="grid gap-2">
            {sorted.map((block) => {
              const label = block.status === "completed" ? "Done" : block.status === "skipped" ? "Skipped"
                : block.id === current?.id ? "Now" : block.id === next?.id ? "Next" : block.kind === "optional" ? "Optional"
                : block.kind === "break" ? "Break" : "Planned";
              return (
                <li key={block.id} className="flex items-center justify-between gap-2 border-b border-[var(--tw-rule)] pb-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium">{block.title}</p>
                    <p className="row-meta">{formatWindow(block, timezone)}</p>
                  </div>
                  <div className="grid justify-items-end gap-1">
                    <Badge tone={label === "Now" ? "active" : "muted"}>{label}</Badge>
                    {block.status === "planned" && block.id !== current?.id ? (
                      <WorkBlockAction blockId={block.id} status="active" label="Start" />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
          <details>
            <summary className="flex cursor-pointer items-center gap-1 text-sm font-medium"><Plus className="size-4" aria-hidden /> Add meeting (Today only)</summary>
            <form action={addTodayMeetingAction} className="mt-2 grid gap-2">
              <label className="grid gap-1 text-sm">Title <Input name="title" required maxLength={200} /></label>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1 text-sm">Starts <Input name="startLocalTime" type="time" required /></label>
                <label className="grid gap-1 text-sm">Ends <Input name="endLocalTime" type="time" required /></label>
              </div>
              <PendingSubmitButton type="submit" size="sm">Add meeting</PendingSubmitButton>
            </form>
          </details>
        </CardContent>
      </Card>
    </aside>
  );
}
