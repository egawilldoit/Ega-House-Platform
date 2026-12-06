"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function AnalyticsDrilldownDrawer({
  open, onOpenChange, title, subtitle, isLoading, errorMessage, hasMore,
  emptyLabel = "No sessions found.", loadingLabel = "Loading sessions…",
  children, onCloseAutoFocus, shownCount, hasMoreLabel = `Showing ${shownCount ?? 0} sessions; more may be available.`,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle: string;
  isLoading: boolean;
  errorMessage: string | null;
  hasMore: boolean;
  emptyLabel?: string;
  loadingLabel?: string;
  hasMoreLabel?: string;
  shownCount?: number;
  children?: ReactNode;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[2px]" />
        <Dialog.Content onCloseAutoFocus={onCloseAutoFocus}
          className="fixed inset-y-0 right-0 z-50 w-full max-w-lg overflow-y-auto border-l border-[#E8E8EB] bg-white text-[#0B0B0C] shadow-xl">
          <header className="sticky top-0 z-10 flex justify-between gap-4 border-b border-[#E8E8EB] bg-white px-6 py-4">
            <div className="min-w-0">
              <Dialog.Title className="break-words text-lg font-semibold">{title}</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-[#71717A]">{subtitle}</Dialog.Description>
            </div>
            <Dialog.Close aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-sm border border-[#E8E8EB] hover:bg-[#F6F6F4]">
              <X size={18} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div className="px-6 py-5" aria-live="polite">
            {isLoading ? (
              <div role="status" className="divide-y divide-[#E8E8EB]">
                <span className="sr-only">{loadingLabel}</span>
                {[0, 1, 2].map((row) => (
                  <div key={row} aria-hidden="true" className="flex justify-between gap-5 py-4 motion-safe:animate-pulse">
                    <span className="h-4 w-1/2 rounded-sm bg-[#F0F0F2]" />
                    <span className="h-4 w-20 rounded-sm bg-[#F0F0F2]" />
                  </div>
                ))}
              </div>
            ) : errorMessage ? <p role="alert">{errorMessage}</p> : children || <p className="text-sm text-[#71717A]">{emptyLabel}</p>}
            {!isLoading && !errorMessage && hasMore && <p className="mt-4 text-sm text-[#71717A]">{hasMoreLabel}</p>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
