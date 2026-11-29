import { SupabaseProjectsRepository } from "@ega/data-access";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getTodayScheduleContext } from "@/lib/services/today-schedule-service";
import { WeeklyRoutineForm } from "./weekly-routine-form";

async function loadRoutineEditor() {
  const { actor, repository, supabase } = await getTodayScheduleContext();
  const scopes = new SupabaseProjectsRepository(supabase);
  const [blocks, areas, projects] = await Promise.all([
    repository.listRoutine(actor),
    scopes.listAreas(actor),
    scopes.listProjects(actor, "all"),
  ]);
  return blocks.ok && areas.ok && projects.ok
    ? { blocks: blocks.value, areas: areas.value, projects: projects.value }
    : null;
}

export async function WeeklyRoutineEditor() {
  const data = await loadRoutineEditor().catch(() => null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Weekly Routine</CardTitle>
        <CardDescription>Set recurring sessions and breaks. Changes apply to days whose schedules have yet to be saved.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {data ? (
          <>
            {data.blocks.map((block) => (
              <WeeklyRoutineForm key={block.id} block={block} position={block.sortOrder} areas={data.areas} projects={data.projects} />
            ))}
            <WeeklyRoutineForm
              position={Math.min(2147483647, (data.blocks.at(-1)?.sortOrder ?? 0) + 10)}
              areas={data.areas}
              projects={data.projects}
            />
          </>
        ) : <p role="status">Weekly routine is unavailable right now.</p>}
      </CardContent>
    </Card>
  );
}
