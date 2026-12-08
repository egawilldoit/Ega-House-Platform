import { useEffect, useSyncExternalStore } from "react";

import {
  hydrateOutbox,
  listOutboxEntries,
  subscribeOutbox,
  type OutboxEntry,
} from "../../lib/outbox";

/** Live outbox snapshot; hydrates from storage once on first mount. */
export function useOutboxEntries(): OutboxEntry[] {
  const entries = useSyncExternalStore(
    subscribeOutbox,
    listOutboxEntries,
    listOutboxEntries,
  );

  useEffect(() => {
    void hydrateOutbox();
  }, []);

  return entries;
}
