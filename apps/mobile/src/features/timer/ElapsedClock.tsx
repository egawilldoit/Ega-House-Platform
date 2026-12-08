import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";

import { AppText } from "../../components/ui";
import { computeElapsedMs, formatElapsed } from "./elapsed";

/** Local display ticker only: one second, zero network calls. */
export function ElapsedClock({
  startedAt,
  variant = "hero",
}: {
  startedAt: string | number;
  variant?: "hero" | "compact";
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(interval);
  }, []);

  return (
    <AppText
      variant={variant === "hero" ? "hero" : "bodyLarge"}
      style={variant === "compact" ? styles.compact : undefined}
    >
      {formatElapsed(computeElapsedMs(startedAt, nowMs))}
    </AppText>
  );
}

const styles = StyleSheet.create({
  compact: {
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
