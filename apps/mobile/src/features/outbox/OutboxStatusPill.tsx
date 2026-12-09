import { Chip } from "../../components/ui";
import { useOnlineStatus } from "../../lib/useOnline";
import type { OutboxEntry } from "../../lib/outbox";

/** Quiet Offline / Queued / Needs-attention pill for Tasks and Notes. */
export function OutboxStatusPill({ entries }: { entries: OutboxEntry[] }) {
  const online = useOnlineStatus();
  const failed = entries.filter((entry) => entry.status === "failed").length;

  if (!online) {
    return (
      <Chip
        label={entries.length ? `Offline · ${entries.length} queued` : "Offline"}
        tone="warning"
      />
    );
  }

  if (failed > 0) return <Chip label={`${failed} needs attention`} tone="danger" />;
  if (entries.length > 0) return <Chip label={`${entries.length} queued`} tone="accent" />;
  return null;
}
