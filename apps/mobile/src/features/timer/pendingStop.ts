import AsyncStorage from "@react-native-async-storage/async-storage";

export const PENDING_STOP_KEY = "ega.mobile.pending-stop.v1";

export type PendingStop = {
  sessionId: string;
  stoppedAtMs: number;
};

export async function getPendingStop(): Promise<PendingStop | null> {
  const raw = await AsyncStorage.getItem(PENDING_STOP_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingStop>;
    if (typeof parsed.sessionId === "string" && typeof parsed.stoppedAtMs === "number") {
      return { sessionId: parsed.sessionId, stoppedAtMs: parsed.stoppedAtMs };
    }
  } catch {
    // Corrupt cache is equivalent to no pending stop.
  }
  return null;
}

export async function setPendingStop(pending: PendingStop): Promise<void> {
  await AsyncStorage.setItem(PENDING_STOP_KEY, JSON.stringify(pending));
}

export async function clearPendingStop(): Promise<void> {
  await AsyncStorage.removeItem(PENDING_STOP_KEY);
}
