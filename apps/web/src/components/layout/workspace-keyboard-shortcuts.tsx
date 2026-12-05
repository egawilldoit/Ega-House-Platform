"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";

import {
  SHORTCUT_ROUTE_MAP,
  SHORTCUT_ROUTE_SEQUENCE,
  SHORTCUT_SEQUENCE_TIMEOUT_MS,
  getShortcutRouteFromSequenceKey,
  isEditableShortcutTarget,
  isExactShortcutCombo,
  shouldOpenShortcutHelp,
} from "@/lib/keyboard-shortcuts";

import { ShortcutHelpSheet } from "./shortcut-help-sheet";
import { useCanonicalUrl } from "@/lib/use-canonical-url";
import {
  COMMAND_PALETTE_EVENT,
  QUICK_TASK_EVENT,
  INBOX_CAPTURE_EVENT,
  SHORTCUT_HELP_EVENT,
} from "@/lib/workspace-events";

/**
 * The palette (500+ lines incl. search wiring) is code-split out of the
 * always-mounted shortcut shell: its chunk downloads only after the first
 * Cmd+K / search-trigger event requests it. `openOnMount` replays that first
 * open once the chunk arrives; later events toggle via the palette's own
 * listener.
 */
const CommandPaletteLazy = dynamic(
  () => import("./command-palette").then((mod) => mod.CommandPalette),
  { ssr: false },
);

const SHORTCUT_NAVIGATION_MARKER = "ega:shortcut-route-target";

function dispatchShortcutEvent(eventName: string) {
  window.dispatchEvent(new CustomEvent(eventName));
}

function setShortcutNavigationMarker(pathname: string) {
  window.sessionStorage.setItem(SHORTCUT_NAVIGATION_MARKER, pathname);
}

function readShortcutNavigationMarker() {
  return window.sessionStorage.getItem(SHORTCUT_NAVIGATION_MARKER);
}

function clearShortcutNavigationMarker() {
  window.sessionStorage.removeItem(SHORTCUT_NAVIGATION_MARKER);
}

export function focusShellHeadingFromShortcutNavigation(currentPathname: string) {
  if (typeof window === "undefined") {
    return;
  }

  const marker = readShortcutNavigationMarker();
  if (marker !== currentPathname) {
    return;
  }

  window.requestAnimationFrame(() => {
    const heading = document.querySelector<HTMLElement>("[data-shell-page-title]");
    heading?.focus();
    clearShortcutNavigationMarker();
  });
}

export function WorkspaceKeyboardShortcuts({ ownerId = null }: { ownerId?: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [helpOpen, setHelpOpen] = useState(false);
  const [paletteRequested, setPaletteRequested] = useState(false);

  useEffect(() => {
    const requestPalette = () => setPaletteRequested(true);
    window.addEventListener(COMMAND_PALETTE_EVENT, requestPalette);
    return () => window.removeEventListener(COMMAND_PALETTE_EVENT, requestPalette);
  }, []);
  const navSequenceRef = useRef<string | null>(null);
  const navSequenceResetRef = useRef<number | null>(null);
  const canonicalUrl = useCanonicalUrl();

  useEffect(() => {
    focusShellHeadingFromShortcutNavigation(pathname);
  }, [pathname]);

  useEffect(() => {
    const openHelp = () => setHelpOpen(true);
    window.addEventListener(SHORTCUT_HELP_EVENT, openHelp);

    return () => {
      window.removeEventListener(SHORTCUT_HELP_EVENT, openHelp);
    };
  }, []);

  useEffect(() => {
    const resetNavSequence = () => {
      navSequenceRef.current = null;
      if (navSequenceResetRef.current !== null) {
        window.clearTimeout(navSequenceResetRef.current);
        navSequenceResetRef.current = null;
      }
    };

    const beginNavSequence = () => {
      navSequenceRef.current = SHORTCUT_ROUTE_SEQUENCE;
      if (navSequenceResetRef.current !== null) {
        window.clearTimeout(navSequenceResetRef.current);
      }
      navSequenceResetRef.current = window.setTimeout(resetNavSequence, SHORTCUT_SEQUENCE_TIMEOUT_MS);
    };

    const navigateToShortcutRoute = (route: `/${string}`) => {
      const targetUrl = canonicalUrl.resolve(route);
      if (route !== pathname) {
        setShortcutNavigationMarker(route);
        router.push(targetUrl);
        return;
      }

      focusShellHeadingFromShortcutNavigation(route);
      clearShortcutNavigationMarker();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isExactShortcutCombo(event, { key: "k", metaOrCtrl: true })) {
        event.preventDefault();
        dispatchShortcutEvent(COMMAND_PALETTE_EVENT);
        return;
      }

      if (isEditableShortcutTarget(event.target)) {
        return;
      }

      if (shouldOpenShortcutHelp(event)) {
        event.preventDefault();
        setHelpOpen(true);
        resetNavSequence();
        return;
      }

      if (isExactShortcutCombo(event, { key: "a", metaOrCtrl: true, shift: true })) {
        event.preventDefault();
        resetNavSequence();
        navigateToShortcutRoute(SHORTCUT_ROUTE_MAP.apps);
        return;
      }

      if (isExactShortcutCombo(event, { key: "n", metaOrCtrl: true, shift: true })) {
        event.preventDefault();
        resetNavSequence();
        dispatchShortcutEvent(QUICK_TASK_EVENT);
        return;
      }

      if (isExactShortcutCombo(event, { key: "i", metaOrCtrl: true, shift: true })) {
        event.preventDefault();
        resetNavSequence();
        dispatchShortcutEvent(INBOX_CAPTURE_EVENT);
        return;
      }

      if (isExactShortcutCombo(event, { key: "t", metaOrCtrl: true, shift: true })) {
        event.preventDefault();
        resetNavSequence();
        navigateToShortcutRoute(SHORTCUT_ROUTE_MAP.timer);
        return;
      }

      const pressedKey = event.key.toLowerCase();
      if (navSequenceRef.current === SHORTCUT_ROUTE_SEQUENCE) {
        const routeId = getShortcutRouteFromSequenceKey(pressedKey);
        if (routeId) {
          event.preventDefault();
          resetNavSequence();
          navigateToShortcutRoute(SHORTCUT_ROUTE_MAP[routeId]);
          return;
        }

        resetNavSequence();
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && pressedKey === SHORTCUT_ROUTE_SEQUENCE) {
        beginNavSequence();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      resetNavSequence();
    };
  }, [pathname, router, canonicalUrl]);

  return (
    <>
      <ShortcutHelpSheet open={helpOpen} onOpenChange={setHelpOpen} ownerId={ownerId} />
      {paletteRequested ? <CommandPaletteLazy ownerId={ownerId} openOnMount /> : null}
    </>
  );
}

export const workspaceShortcutEvents = {
  openHelp: SHORTCUT_HELP_EVENT,
  openQuickTask: QUICK_TASK_EVENT,
  openInboxCapture: INBOX_CAPTURE_EVENT,
};
