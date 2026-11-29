"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

type OverflowTitleProps = {
  /** Full text revealed as the native tooltip only when it is truncated. */
  title: string;
  children?: ReactNode;
  className?: string;
};

/**
 * Text that exposes its full value through a native tooltip only when the
 * rendered text actually overflows its box.
 *
 * The element stays unchanged on the server and before paint, so hydration
 * never produces a tooltip the user did not need. Reuses the caller's
 * truncation classes (`truncate`, `row-title`, …); it adds no layout of its own.
 */
export function OverflowTitle({ title, children, className }: OverflowTitleProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => {
      setOverflowing(element.scrollWidth > element.clientWidth);
    };

    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [title]);

  return (
    <span ref={ref} className={className} title={overflowing ? title : undefined}>
      {children ?? title}
    </span>
  );
}
