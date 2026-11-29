"use client";

import { useState, useTransition } from "react";
import { CalendarClock } from "lucide-react";
import { assignTaskSessionAction } from "@/app/(workspace)/today/work-block-actions";
import { PropertyPill } from "@/components/ui/property-pill";

export type TaskSessionOption = { id: string; title: string };

export function TaskSessionSelector({
  taskId, options, assigned,
}: {
  taskId: string;
  options: TaskSessionOption[];
  assigned?: TaskSessionOption;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const items = options.map((block) => ({ id: block.id, label: block.title }));
  if (assigned) items.push({ id: "remove", label: "Remove from session" });
  if (!items.length) return null;

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <PropertyPill
        label="Session"
        value={assigned?.id ?? null}
        displayValue="Session"
        triggerLabel={assigned ? `Session: ${assigned.title}` : "Session"}
        icon={<CalendarClock className="size-3.5" />}
        disabled={pending}
        items={items}
        onSelect={(item) => {
          const blockId = item.id === "remove" ? null : item.id;
          startTransition(async () => {
            const result = await assignTaskSessionAction(taskId, blockId);
            setError(result);
          });
        }}
      />
      {error ? <span role="alert" className="text-xs text-destructive">{error}</span> : null}
    </span>
  );
}
