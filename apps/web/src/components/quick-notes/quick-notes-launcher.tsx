"use client";

import dynamic from "next/dynamic";
import { StickyNote } from "lucide-react";

import { useActiveTimer } from "@/components/timer/floating-timer/active-timer-provider";

/**
 * The editor panel is code-split: this wrapper stays mounted in the shell
 * (cheap), but the panel chunk only downloads after the first open.
 */
const QuickNotesPanelLazy = dynamic(
  () => import("./quick-notes-panel").then((mod) => mod.QuickNotesPanel),
  { ssr: false },
);

/**
 * Top-bar entry point for Quick Notes. Mounted once via the workspace shell's
 * top-bar slot so it is reachable from every authenticated route.
 *
 * The panel is a separate component mounted outside the shell: the top bar is
 * a stacking context (sticky + z-index), so a fixed panel rendered inside it
 * would be painted behind the sidebar and appear clipped.
 */
export function QuickNotesLauncher() {
  const { quickNotes } = useActiveTimer();

  if (quickNotes.panelOpen) {
    return null;
  }

  return (
    <button
      type="button"
      className="topbar-icon-button ega-quick-notes-launcher"
      onClick={quickNotes.openPanel}
      aria-label="Open Quick notes"
      title="Quick notes"
      data-testid="quick-notes-launcher"
    >
      <StickyNote aria-hidden="true" />
    </button>
  );
}

/**
 * Shell-mounted panel gate. Renders the lazily loaded editor only while the
 * panel is open, so closed sessions never download its chunk.
 */
export function QuickNotesPanel() {
  const { quickNotes } = useActiveTimer();

  if (!quickNotes.panelOpen) {
    return null;
  }

  return <QuickNotesPanelLazy />;
}
