package com.egahouse.timernotification

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Phase 0 stub. Phase 3 implements a plain ongoing chronometer notification
 * with the Android NotificationManager, driven by the session start time.
 */
class EgaTimerNotificationModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("EgaTimerNotification")

    Function("showTimerNotification") { _: Map<String, Any?> -> }

    Function("updateTimerNotification") { _: Map<String, Any?> -> }

    Function("dismissTimerNotification") { }
  }
}
