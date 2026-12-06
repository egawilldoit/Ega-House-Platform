"use client";

import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";

export function AnalyticsDrilldownDrawer({ open, onOpenChange, title, subtitle, isLoading, errorMessage, hasMore, emptyLabel, children, onCloseAutoFocus, shownCount }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; subtitle: string;
  isLoading: boolean; errorMessage: string | null; hasMore: boolean; emptyLabel?: string; shownCount?: number; children?: ReactNode; onCloseAutoFocus?: (event: Event) => void;
}) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
      <Dialog.Content onCloseAutoFocus={onCloseAutoFocus} className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col overflow-y-auto border-l border-[#E8E8EB] bg-white p-6 text-[#0B0B0C] shadow-xl">
        <div className="flex items-start justify-between gap-4"><div><Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title><Dialog.Description className="mt-1 text-sm text-[#71717A]">{subtitle}</Dialog.Description></div><Dialog.Close aria-label="Close" className="min-h-11 min-w-11 text-xl">×</Dialog.Close></div>
        <div className="mt-6" aria-live="polite">{isLoading ? <div role="status" className="animate-pulse text-sm text-[#71717A]">Loading sessions…</div> : errorMessage ? <p role="alert">{errorMessage}</p> : children || <p className="text-sm text-[#71717A]">{emptyLabel ?? "No sessions found."}</p>}</div>
        {!isLoading && hasMore ? <p className="mt-4 text-sm text-[#71717A]">Showing {shownCount ?? 0} sessions; more may be available.</p> : null}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
