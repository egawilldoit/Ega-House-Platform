"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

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
    <details className="border-b border-[var(--ega-divider)] px-4 py-3 text-sm">
      <summary className="cursor-pointer">Backlog preparation ({checked.length}/{steps.length})</summary>
      <ul className="mt-2 space-y-2">
        {steps.map(({ label, href }, index) => (
          <li key={label} className="flex items-center gap-2">
            <input type="checkbox" aria-label={label} checked={checked.includes(index)} onChange={(event) => {
              const next = event.target.checked ? [...checked, index] : checked.filter((item) => item !== index);
              setChecked(next);
              try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
            }} />
            <Link href={href} className="underline">{label}</Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
