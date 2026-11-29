"use client";

import { useEffect } from "react";
import { isEditableShortcutTarget, readCharacterShortcutsEnabled } from "@/lib/keyboard-shortcuts";

export function TodayCockpitShortcuts({ ownerId }: { ownerId: string }) {
  useEffect(() => {
    if (!ownerId) return;

    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || isEditableShortcutTarget(event.target) ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      ) return;

      const key = event.key === " " ? "Space" : event.key.toLowerCase() === "s" ? "S" : null;
      if (!key || !readCharacterShortcutsEnabled(window.localStorage, ownerId)) return;
      if (key === "Space" && event.target instanceof Element &&
        event.target.closest('a, button, summary, [role="button"]')) return;

      const button = document.querySelector<HTMLButtonElement>(
        `[data-today-now] button[aria-keyshortcuts="${key}"]:enabled`,
      );
      if (!button) return;
      event.preventDefault();
      button.click();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ownerId]);

  return null;
}
