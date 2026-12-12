"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { formatMad } from "../../money/_components/money-format";

const storageKey = "ega.analytics.money.hideAmounts";
const MoneyPrivacyContext = createContext({ hidden: true, toggle: () => {}, formatVisibleMad: formatMad });

export function MoneyPrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setHidden(localStorage.getItem(storageKey) === "true");
    } catch {
      // Browsers can disable storage while still allowing an in-memory preference.
    }
    setReady(true);
  }, []);

  function toggle() {
    const next = !hidden;
    setHidden(next);
    try {
      localStorage.setItem(storageKey, String(next));
    } catch {
      // Keep the preference for this visit.
    }
  }

  function formatVisibleMad(minor: number) {
    const amount = formatMad(minor);
    return hidden || !ready ? amount.replace(/[\p{Nd}−-]/gu, "•") : amount;
  }

  return <MoneyPrivacyContext.Provider value={{ hidden, toggle, formatVisibleMad }}>
    {children}
  </MoneyPrivacyContext.Provider>;
}

export function useMoneyPrivacy() {
  return useContext(MoneyPrivacyContext);
}

export function MoneyPrivacyToggle() {
  const { hidden, toggle } = useMoneyPrivacy();
  const Icon = hidden ? Eye : EyeOff;
  return (
    <button type="button" aria-pressed={hidden} onClick={toggle}
      className="inline-flex min-h-11 w-36 items-center justify-center gap-2 rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface)] px-3 text-sm hover:bg-[var(--ega-surface-hover)]">
      <Icon aria-hidden="true" size={16} />
      {hidden ? "Show amounts" : "Hide amounts"}
    </button>
  );
}

export function MadValue({ minor }: { minor: number | null }) {
  const { formatVisibleMad } = useMoneyPrivacy();
  return <span className="font-mono tabular-nums">{minor === null ? "—" : formatVisibleMad(minor)}</span>;
}
