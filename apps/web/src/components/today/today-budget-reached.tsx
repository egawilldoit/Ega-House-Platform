"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function TodayBudgetReached() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--ega-border)] px-3 py-2">
      <p className="text-sm" role="status">Budget reached</p>
      <Button size="sm" variant="ghost" onClick={() => setDismissed(true)}>Continue anyway</Button>
    </div>
  );
}
