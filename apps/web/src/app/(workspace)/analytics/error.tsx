"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { WorkspaceErrorFallback } from "@/components/layout/workspace-error-fallback";

type AnalyticsErrorPageProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

export default function AnalyticsErrorPage({ error, reset }: AnalyticsErrorPageProps) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return <WorkspaceErrorFallback reset={reset} scopeLabel="Analytics Workspace" />;
}
