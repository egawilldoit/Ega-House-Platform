import type { WeeklyReviewReadModel } from "@ega/application";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { CompactStat } from "@/components/ui/metric";
import { formatDisplayDuration } from "@/lib/presentation-format";
import { formatTaskToken } from "@/lib/task-domain";

export type WeeklyStats = {
  tasksCreated: number;
  sessionsLogged: number;
  trackedSeconds: number;
  goalsTouched: number;
  goalStatusCounts: Array<{ status: string; count: number }>;
};

type StatsCardsProps = { stats: WeeklyStats };

function formatStatusToken(status: string) {
  return formatTaskToken(status);
}

export function StatsCards({ stats }: StatsCardsProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <CompactStat label="Tasks created" value={stats.tasksCreated} />
        <CompactStat label="Sessions logged" value={stats.sessionsLogged} />
        <CompactStat label="Focus time" value={formatDisplayDuration(stats.trackedSeconds, "minute")} />
        <CompactStat label="Goals touched" value={stats.goalsTouched} />
      </div>

      {stats.goalStatusCounts.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {stats.goalStatusCounts.map((entry) => (
            <Badge key={entry.status} tone="muted">
              {entry.count} {formatStatusToken(entry.status)}
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export type { WeeklyStats as WeeklyStatsType };

export function WeeklyRoutineCard({ routine }: { routine?: WeeklyReviewReadModel["routine"] }) {
  const evidence = routine?.status === "available" ? routine.evidence : null;

  return (
    <Card title="Weekly routine & execution">
      <CardContent>
        {evidence ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5" aria-label="Core work block status">
              <Badge tone="muted">{evidence.core.completed} core completed</Badge>
              <Badge tone="muted">{evidence.core.skipped} core skipped</Badge>
              <Badge tone="muted">{evidence.core.planned} core planned</Badge>
              {evidence.core.active > 0 ? <Badge tone="muted">{evidence.core.active} core active</Badge> : null}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <CompactStat label="Attributed" value={formatDisplayDuration(evidence.attributedSeconds, "second")} />
              <CompactStat label="Unallocated" value={formatDisplayDuration(evidence.unallocatedSeconds, "second")} />
              <CompactStat label="Early release" value={formatDisplayDuration(evidence.earlyReleasedMinutes * 60)} />
              <CompactStat label="Overtime" value={formatDisplayDuration(evidence.overtimeSeconds, "second")} />
            </div>
            {evidence.byBlock.length > 0 ? (
              <details className="text-ega-text-secondary">
                <summary className="cursor-pointer">Tracked time by block and area</summary>
                <div className="mt-2 grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="glass-label">Blocks</p>
                    <ul className="mt-1 space-y-1">
                      {evidence.byBlock.map((block) => (
                        <li key={block.id} className="flex justify-between gap-3">
                          <span>{block.title}</span>
                          <span>{formatDisplayDuration(block.trackedSeconds, "second")}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="glass-label">Areas</p>
                    <ul className="mt-1 space-y-1">
                      {evidence.byArea.map((area) => (
                        <li key={area.id ?? "unassigned"} className="flex justify-between gap-3">
                          <span>{area.name}</span>
                          <span>{formatDisplayDuration(area.trackedSeconds, "second")}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </details>
            ) : null}
          </div>
        ) : (
          <p className="text-ega-text-secondary">
            {routine?.status === "empty" ? "No work blocks were recorded for this week." : "Routine evidence is unavailable for this week."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
