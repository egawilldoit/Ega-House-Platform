import Link from "next/link";
import { Check } from "lucide-react";
import type { MouseEventHandler } from "react";

import { cn } from "@/lib/utils";

type FilterPillProps = {
  href?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  label: string;
  active?: boolean;
  ariaCurrent?: "page";
  disabled?: boolean;
  /** Prefetch route data for URL-pill navigation. */
  prefetch?: boolean;
};

export function FilterPill({
  href,
  onClick,
  label,
  active = false,
  ariaCurrent,
  disabled = false,
  prefetch,
}: FilterPillProps) {
  const classes = cn(
    "filter-pill",
    active && "filter-pill-active",
    disabled && "pointer-events-none opacity-50",
  );

  if (href) {
    return (
      <Link
        href={href}
        prefetch={prefetch}
        scroll={false}
        aria-current={ariaCurrent}
        onClick={onClick}
        className={classes}
      >
        {active ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
        <span>{label}</span>
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={classes}
    >
      {active ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
      <span>{label}</span>
    </button>
  );
}
