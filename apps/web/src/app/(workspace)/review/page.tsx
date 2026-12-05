import { Suspense } from "react";

import { WorkspacePageHeader } from "@/components/layout/workspace-page-header";
import type { Metadata } from "next";
import { CanonicalLink } from "@/components/layout/canonical-link";
import { getFrictionRadar } from "@/lib/services/friction-service";
import { getHealthSnapshotData } from "@/lib/services/health-snapshot-service";
import { getReviewPageModel } from "./_lib/review-page-model";
import { ExportCsvButton } from "@/components/ui/export-csv-button";
import { ReviewPageView } from "./_components/ReviewPageView";
import { EvidenceReviewPanel } from "./_components/evidence-review-panel";
import { getWebEvidenceReview } from "@/lib/services/evidence-review-service";

export const metadata: Metadata = {
  title: "Review",
  description: "Weekly review reflection workflow.",
};

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string; weekOf?: string }>;
}) {
  const resolvedSearchParams = await searchParams;
  // Start the secondary evidence read immediately so it still runs in
  // parallel with the primary reads; only its *rendering* is streamed.
  const evidenceRead = getWebEvidenceReview({}).catch(() => ({
    data: null as null,
    errorMessage: null as string | null,
  }));
  const [model, health, friction] = await Promise.all([
    getReviewPageModel(resolvedSearchParams),
    getHealthSnapshotData().catch(() => ({
      errorMessage: "Health evidence is unavailable.",
      data: null,
      recommendations: [],
    })),
    getFrictionRadar().catch(() => ({
      errorMessage: "Friction evidence is unavailable.",
      data: null,
    })),
  ]);

  return (
    <>
      <WorkspacePageHeader
        title="Review"
        description="Weekly review reflection workflow."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CanonicalLink
              href="/timer#recent-sessions"
              className="btn-instrument btn-instrument-muted flex h-8 items-center px-3 text-sm"
            >
              Timer history
            </CanonicalLink>
            <ExportCsvButton href={resolvedSearchParams.weekOf ? `/review/export?weekOf=${encodeURIComponent(resolvedSearchParams.weekOf)}` : "/review/export"}>
              Export CSV
            </ExportCsvButton>
          </div>
        }
      />
      <ReviewPageView model={model} health={health} friction={friction} />
      <Suspense fallback={null}>
        <EvidenceReviewSection evidenceRead={evidenceRead} />
      </Suspense>
    </>
  );
}

/** Two-week evidence review (PO-12): failure only skips the panel. */
async function EvidenceReviewSection({
  evidenceRead,
}: {
  evidenceRead: ReturnType<typeof getWebEvidenceReview>;
}) {
  const evidence = await evidenceRead;

  return evidence.data ? <EvidenceReviewPanel data={evidence.data} /> : null;
}
