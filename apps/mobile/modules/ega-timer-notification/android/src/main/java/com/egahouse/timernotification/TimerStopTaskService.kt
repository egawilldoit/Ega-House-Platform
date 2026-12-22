package com.egahouse.timernotification

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Runs the JS headless Stop task ("EgaTimerStop") when the notification Stop
 * action is pressed and no warm JS listener observes it.
 */
class TimerStopTaskService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val resolvedIntent = intent ?: return null
    val sessionId = resolvedIntent
      .getStringExtra(EgaTimerNotificationModule.EXTRA_SESSION_ID)
      ?.takeIf { it.isNotEmpty() }
      ?: return null
    val pressedAtMs = resolvedIntent
      .getLongExtra(EgaTimerNotificationModule.EXTRA_PRESSED_AT_MS, 0L)
      .takeIf { it > 0L }
      ?: System.currentTimeMillis()

    val data = Arguments.createMap().apply {
      putString("sessionId", sessionId)
      putDouble("pressedAtMs", pressedAtMs.toDouble())
    }

    return HeadlessJsTaskConfig(
      taskKey = "EgaTimerStop",
      data = data,
      timeout = 60_000L,
      isAllowedInForeground = true,
    )
  }
}
