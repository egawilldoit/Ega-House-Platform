import { useLayoutEffect, useRef, type RefObject } from "react";

const MOVE_MS = 240;
// A short warm-up, a quick move, then a long settle so the eye can follow.
const MOVE_EASING = "cubic-bezier(0.2, 0, 0, 1)";

/**
 * Slide cards to their new place whenever the board changes outside a drag: a
 * menu move, a rejected save, a cancelled project choice. During a drag the
 * drag library owns movement, so positions are only recorded afterwards.
 *
 * `offsetLeft/Top` ignore transforms and scrolling, which keeps a measurement
 * taken mid-animation correct.
 */
export function useBoardMotion(boardRef: RefObject<HTMLElement | null>, dragging: boolean) {
  const positions = useRef<Map<string, { x: number; y: number }> | null>(null);
  const wasDragging = useRef(false);

  useLayoutEffect(() => {
    if (dragging) {
      wasDragging.current = true;
      return;
    }
    const board = boardRef.current;
    if (!board) return;

    const previous = positions.current;
    const next = new Map<string, { x: number; y: number }>();
    const elements = new Map<string, HTMLElement>();
    for (const element of board.querySelectorAll<HTMLElement>("[data-card-key]")) {
      const key = element.dataset.cardKey!;
      next.set(key, { x: element.offsetLeft, y: element.offsetTop });
      elements.set(key, element);
    }
    positions.current = next;

    const justDropped = wasDragging.current;
    wasDragging.current = false;
    if (
      !previous || justDropped || typeof board.animate !== "function" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) return;

    // A saved idea or new card comes back with its real id in the same place.
    const replaced = new Set(
      [...previous].filter(([key]) => !next.has(key)).map(([, { x, y }]) => `${x},${y}`),
    );
    for (const [key, element] of elements) {
      const to = next.get(key)!;
      const from = previous.get(key);
      if (!from) {
        if (replaced.has(`${to.x},${to.y}`)) continue;
        element.animate(
          [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }],
          { duration: MOVE_MS, easing: MOVE_EASING },
        );
      } else if (from.x !== to.x || from.y !== to.y) {
        element.animate(
          [{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: "none" }],
          { duration: MOVE_MS, easing: MOVE_EASING },
        );
      }
    }
  });
}
