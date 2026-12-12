import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

type EmptyStateProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  actionHref,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 px-5 py-10 text-center",
        className,
      )}
    >
      <span
        className="mb-1 grid h-10 w-10 place-items-center rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)]"
        aria-hidden="true"
      >
        <Icon className="h-4 w-4 text-[color:var(--ega-text-secondary)]" />
      </span>
      <p className="text-[length:var(--text-body-lg)] font-semibold tracking-[var(--tracking-tight)] text-[color:var(--ega-text)]">
        {title}
      </p>
      <p className="max-w-[48ch] text-[length:var(--text-meta-lg)] leading-[var(--leading-snug)] text-[color:var(--ega-text-secondary)] [text-wrap:pretty]">
        {description}
      </p>
      {action ? <div className="mt-2">{action}</div> : null}
      {actionLabel && actionHref ? (
        <Link
          href={actionHref}
          className="btn-instrument btn-instrument-muted mt-2 inline-flex h-10 items-center px-4 text-[length:var(--text-meta-lg)]"
        >
          {actionLabel}
        </Link>
      ) : null}
    </div>
  );
}
