import { AppRegistry } from "react-native";

import { createHeadlessStopTask } from "../../modules/ega-timer-notification/headlessStopTask";
import { handleNotificationStopAction } from "../features/notifications/timerNotificationService";
import { syncTracking } from "./trackingSync";

const headlessStopTask = createHeadlessStopTask({
  stop: (sessionId, pressedAtMs) => handleNotificationStopAction(sessionId, pressedAtMs),
  sync: syncTracking,
});

AppRegistry.registerHeadlessTask("EgaTimerStop", () => headlessStopTask);
