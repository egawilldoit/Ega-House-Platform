import Link from "next/link";

export type MoneyTab = "cockpit" | "ledger" | "plan" | "recurring";

export function MoneyNavigation({ active, periodId }: { active: MoneyTab; periodId?: string | null }) {
  const sections = [
    { id: "cockpit", label: "Cockpit" },
    { id: "ledger", label: "Ledger" },
    { id: "plan", label: "Plan & Period" },
    { id: "recurring", label: "Recurring" },
  ] as const;

  return (
    <nav aria-label="Money sections" className="mt-4 border-b border-ega-border">
      <ul className="flex flex-wrap gap-x-3 text-[length:var(--text-body)]">
        {sections.map(({ id, label }) => {
          const query = new URLSearchParams();
          if (id !== "cockpit" && id !== "recurring") query.set("tab", id);
          if (periodId && id !== "recurring") query.set("periodId", periodId);
          const path = id === "recurring" ? "/money/recurring" : "/money";
          return (
            <li key={id}>
              <Link
                className="inline-flex min-h-11 items-center border-b-2 border-transparent px-2 aria-[current=page]:border-current aria-[current=page]:font-semibold"
                prefetch={false}
                aria-current={active === id ? "page" : undefined}
                href={query.size ? `${path}?${query}` : path}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
