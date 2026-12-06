import { WorkspaceSkeletonShell } from "@/components/layout/workspace-skeleton-shell";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function AnalyticsLoadingPage() {
  return (
    <WorkspaceSkeletonShell title="Analytics" description="Work and money charts.">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end gap-3">
          <Skeleton className="h-8 w-40 rounded-sm" />
          <Skeleton className="h-8 w-24 rounded-sm" />
          <Skeleton className="h-8 w-24 rounded-sm" />
        </div>
        <Card>
          <CardHeader>
            <Skeleton className="h-4 w-32 rounded-sm" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-44 w-full rounded-sm" />
          </CardContent>
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <Skeleton className="h-4 w-28 rounded-sm" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-32 w-full rounded-sm" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <Skeleton className="h-4 w-28 rounded-sm" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-32 w-full rounded-sm" />
            </CardContent>
          </Card>
        </div>
      </div>
    </WorkspaceSkeletonShell>
  );
}
