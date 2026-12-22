import type { Metadata } from "next";
import { ManualSessionDialog } from "@/components/timer/manual-session-dialog";
import { TimerActionFeedback } from "@/components/timer/timer-action-feedback";
import { TrackingSettingsDialog } from "@/components/timer/tracking-settings-dialog";
import { ExportCsvButton } from "@/components/ui/export-csv-button";
import { createManualSessionAction } from "./actions";
import { getTimerPageModel } from "./_lib/timer-page-model";
import { TimerPageView } from "./_components/TimerPageView";

export const metadata: Metadata = {
  title: "Timer",
  description: "Start and stop focused task sessions.",
};

export default async function TimerPage({
  searchParams,
}: {
  searchParams: Promise<{
    actionError?: string;
    actionSuccess?: string;
    stoppedTaskId?: string;
    stoppedSessionId?: string;
    project?: string;
    range?: string;
    history?: string;
  }>;
}) {
  const resolvedSearchParams = await searchParams;
  const model = await getTimerPageModel(resolvedSearchParams);
  const manualSessionTasks = model.tasks.map((task) => ({
    id: task.id,
    title: task.title,
    projectName: task.projects?.name ?? null,
  }));
  return (
    <>
      <header className="app-page-header items-center">
        <h1
          tabIndex={-1}
          data-shell-page-title
          className="app-page-title focus:outline-none"
        >
          Timer
        </h1>
        <div className="app-page-actions">
          <TrackingSettingsDialog />
          <ExportCsvButton
            href="/timer/export"
            defaultFilename="timer-sessions.csv"
            className="btn-instrument btn-instrument-muted flex h-8 items-center px-3 text-sm"
          >
            Export CSV
          </ExportCsvButton>
          <ManualSessionDialog
            tasks={manualSessionTasks}
            todayDate={model.todayDate}
            action={createManualSessionAction}
          />
        </div>
      </header>
      <TimerActionFeedback actionError={model.actionError} actionSuccess={model.actionSuccess} />
      <TimerPageView model={model} />
    </>
  );
}
