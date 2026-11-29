import Link from "next/link";

import { formatDisplayDuration } from "@/lib/presentation-format";
import { getTodayWeeklyObjectives } from "@/lib/services/today-weekly-objectives-service";

export async function TodayWeeklyObjectives({ date, timezone }: { date: string; timezone: string }) {
  const data = await getTodayWeeklyObjectives(date, timezone).catch(() => null);

  return (
    <details className="tw-disclosure" data-testid="today-weekly-objectives">
      <summary className="cursor-pointer py-1 text-sm font-medium">Weekly objectives</summary>
      <div className="mt-3 grid gap-4 text-sm">
        {data ? (
          <>
            <div>
              <h2 className="font-medium">Goals</h2>
              {data.goals?.length ? (
                <ul className="mt-1 grid gap-1">
                  {data.goals.map((goal) => (
                    <li key={goal.id} className="flex flex-wrap justify-between gap-x-3">
                      <Link href={`/goals?goal=${goal.id}`} className="underline">{goal.title}</Link>
                      <span>{goal.linkedTasks.length ? `${goal.progressPercent}% of linked tasks done` : "No linked tasks"}</span>
                    </li>
                  ))}
                </ul>
              ) : <p>{data.goals ? "No goals to show." : "Goal progress is unavailable."}</p>}
            </div>
            <div>
              <h2 className="font-medium">Routine this week</h2>
              {data.habits?.length ? (
                <ul className="mt-1 grid gap-1">
                  {data.habits.map((habit) => (
                    <li key={habit.key} className="flex flex-wrap justify-between gap-x-3">
                      <span>{habit.title}</span>
                      <span>{habit.completedDates.size} {habit.completedDates.size === 1 ? "day" : "days"} completed</span>
                    </li>
                  ))}
                </ul>
              ) : <p>{data.habits ? "No routine sessions completed this week." : "Routine evidence is unavailable."}</p>}
            </div>
            <p>{data.work ? `${formatDisplayDuration(data.work.trackedSeconds)} tracked this week` : "Weekly tracked time is unavailable."}</p>
          </>
        ) : <p>Weekly evidence is unavailable right now.</p>}
        <Link href="/review" className="w-fit underline">Open weekly review</Link>
      </div>
    </details>
  );
}
