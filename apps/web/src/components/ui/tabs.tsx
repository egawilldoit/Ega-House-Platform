"use client";

import {
  createContext,
  useContext,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";

import { cn } from "@/lib/utils";

type TabsContextValue = {
  value: string;
  onValueChange: (value: string) => void;
};

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext() {
  const context = useContext(TabsContext);

  if (!context) {
    throw new Error("Tabs components must be used within <Tabs>.");
  }

  return context;
}

type TabsProps = {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  className?: string;
};

export function Tabs({ value, onValueChange, children, className }: TabsProps) {
  return (
    <TabsContext.Provider value={{ value, onValueChange }}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  );
}

export function TabsList({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-1 rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] p-1",
        className,
      )}
      {...props}
    />
  );
}

type TabsTriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  value: string;
};

export function TabsTrigger({
  className,
  value,
  children,
  ...props
}: TabsTriggerProps) {
  const { value: activeValue, onValueChange } = useTabsContext();
  const isActive = value === activeValue;
  // aria-pressed is a toggle-button state; tab semantics use aria-selected
  // instead. Never emit both when the caller renders a real tab.
  const omitPressed = props.role === "tab" || props["aria-selected"] !== undefined;

  return (
    <button
      type="button"
      className={cn(
        "rounded-full px-3 py-2 text-sm font-medium transition-precise focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ega-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ega-surface)]",
        isActive
          ? "bg-[var(--ega-ink)] text-[color:var(--ega-on-ink)]"
          : "text-[color:var(--ega-text-secondary)] hover:bg-[var(--ega-surface-hover)] hover:text-[color:var(--ega-text)]",
        className,
      )}
      onClick={() => onValueChange(value)}
      aria-pressed={omitPressed ? undefined : isActive}
      {...props}
    >
      {children}
    </button>
  );
}

type TabsContentProps = HTMLAttributes<HTMLDivElement> & {
  value: string;
};

export function TabsContent({
  className,
  value,
  children,
  ...props
}: TabsContentProps) {
  const { value: activeValue } = useTabsContext();

  if (value !== activeValue) {
    return null;
  }

  return (
    <div className={className} {...props}>
      {children}
    </div>
  );
}
