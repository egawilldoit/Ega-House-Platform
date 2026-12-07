import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";

import { AppText } from "../../components/ui";
import { computeElapsedMs, formatElapsed } from "./elapsed";

/** Local display ticker only: one second, zero network calls. */
export function ElapsedClock({ startedAt }: { startedAt: string | number }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(interval);
  }, []);

  return (
    <AppText variant="page" style={styles.clock}>
      {formatElapsed(computeElapsedMs(startedAt, nowMs))}
    </AppText>
  );
}

const styles = StyleSheet.create({
  clock: {
    fontSize: 44,
    lineHeight: 52,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
