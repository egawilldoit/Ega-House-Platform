import { focusManager, onlineManager } from "@tanstack/react-query";
import { useEffect } from "react";

import { flushOutbox, hydrateOutbox } from "../../lib/outbox";

/**
 * Drains the capture outbox on launch, on reconnect, and when the app returns
 * to the foreground. Event-driven on purpose: there is no polling timer.
 */
export function OutboxFlusher() {
  useEffect(() => {
    const flushIfOnline = () => {
      if (onlineManager.isOnline()) void flushOutbox();
    };

    void hydrateOutbox().then(flushIfOnline);

    const stopOnline = onlineManager.subscribe((online) => {
      if (online) void flushOutbox();
    });
    const stopFocus = focusManager.subscribe((focused) => {
      if (focused) flushIfOnline();
    });

    return () => {
      stopOnline();
      stopFocus();
    };
  }, []);

  return null;
}
