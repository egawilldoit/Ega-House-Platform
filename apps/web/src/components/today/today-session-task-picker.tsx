"use client";

import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { assignTaskSessionAction, searchSessionTasksAction } from "@/app/(workspace)/today/work-block-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MenuList } from "@/components/ui/menu-list";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function TodaySessionTaskPicker({ blockId }: { blockId: string }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof searchSessionTasksAction>> | null>(null);

  function find(query: string) {
    startTransition(async () => setResult(await searchSessionTasksAction(query)));
  }

  return (
    <Popover open={open} onOpenChange={(value) => {
      setOpen(value);
      if (value) find(search);
    }}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost"><Plus className="size-4" aria-hidden /> Add an existing task to this session</Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[90vw]">
        <form className="flex gap-2 p-2" onSubmit={(event) => {
          event.preventDefault();
          find(search);
        }}>
          <Input aria-label="Search existing tasks" value={search} onChange={(event) => setSearch(event.target.value)} />
          <Button size="sm" type="submit" disabled={pending}>Search</Button>
        </form>
        {result?.error ? <p className="p-2 text-sm" role="alert">{result.error}</p> : null}
        {result?.tasks.length ? (
          <MenuList label="Existing tasks" value={null} items={result.tasks.map(({ id, title }) => ({ id, label: title, disabled: pending }))}
            onSelect={(task) => {
              if (pending) return;
              startTransition(async () => {
                const error = await assignTaskSessionAction(task.id, blockId);
                if (error) setResult({ ...result, error });
                else setOpen(false);
              });
            }}
          />
        ) : <p className="p-2 text-sm" role="status">{pending ? "Finding tasks…" : "No matching tasks."}</p>}
      </PopoverContent>
    </Popover>
  );
}
