"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";

const steps = [
  { label: "Review work in progress", href: "/tasks?status=in_progress" },
  { label: "Review overdue tasks", href: "/tasks?due=overdue" },
  { label: "Review project scope", href: "/tasks/projects" },
  { label: "Process Inbox captures", href: "/tasks?tab=inbox" },
  { label: "Review priorities", href: "/tasks" },
  { label: "Plan the next work session", href: "/today" },
];

export function BacklogPreparation({ ownerId }: { ownerId: string }) {
  const key = `${ownerId}:tasks:backlog-preparation`;
  const [checked, setChecked] = useState<number[]>([]);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(saved)) setChecked(saved.filter((entry) => Number.isInteger(entry)));
    } catch {
      setChecked([]);
    }
  }, [key]);

  return (
    <details className="disclosure border-b border-[var(--ega-divider)] bg-[var(--ega-surface-subtle)]/60 px-5 py-2.5 text-xs text-[color:var(--ega-text-secondary)]">
      <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <ChevronDown className="disclosure-chevron h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium text-[color:var(--ega-text)]">
          Backlog preparation
        </span>
        <span className="inline-flex h-5 items-center rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] px-2 font-mono text-[length:var(--text-micro)] tabular-nums text-[color:var(--ega-text-secondary)]">
          {checked.length}/{steps.length}
        </span>
      </summary>
      <ul className="mt-2 grid gap-1.5 pl-[22px]">
        {steps.map(({ label, href }, index) => (
          <li key={label} className="flex items-center gap-2">
            <input
              type="checkbox"
              aria-label={label}
              checked={checked.includes(index)}
              onChange={(event) => {
                const next = event.target.checked
                  ? [...checked, index]
                  : checked.filter((item) => item !== index);
                setChecked(next);
                try {
                  localStorage.setItem(key, JSON.stringify(next));
                } catch {}
              }}
              className="h-4 w-4 shrink-0"
            />
            <Link href={href} className="hover:text-[color:var(--ega-text)] hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
