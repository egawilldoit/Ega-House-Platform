import { WorkspaceSkeletonShell } from "@/components/layout/workspace-skeleton-shell";
import { Skeleton } from "@/components/ui/skeleton";

const CARDS_PER_COLUMN = [3, 4, 3, 2];

export default function TasksLoadingPage() {
  return (
    <WorkspaceSkeletonShell title="Tasks" actions={<Skeleton className="h-8 w-24" />}>
      <div className="grid grid-cols-4 gap-3 max-[1100px]:grid-cols-2 max-[761px]:grid-cols-1">
        {CARDS_PER_COLUMN.map((count, column) => (
          <div key={column} className="flex flex-col gap-2 rounded-[var(--radius-lg)] bg-[var(--ega-surface-subtle)] p-2">
            <Skeleton className="mb-1 h-6 w-24" />
            {Array.from({ length: count }, (_, card) => <Skeleton key={card} className="h-14 w-full" />)}
          </div>
        ))}
      </div>
    </WorkspaceSkeletonShell>
  );
}
