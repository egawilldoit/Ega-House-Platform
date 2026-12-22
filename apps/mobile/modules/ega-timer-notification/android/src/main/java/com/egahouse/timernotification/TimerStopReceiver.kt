package com.egahouse.timernotification

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.facebook.react.HeadlessJsTaskService

/**
 * Handles the notification Stop action. A warm JS runtime that is observing
 * the stop event receives the event; otherwise a headless JS task service
 * performs the stop with the app closed.
 */
class TimerStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != EgaTimerNotificationModule.ACTION_STOP_TIMER) return
    val sessionId = intent.getStringExtra(EgaTimerNotificationModule.EXTRA_SESSION_ID) ?: return
    val pressedAtMs = System.currentTimeMillis()

    EgaTimerNotificationModule.updateTimerNotificationBody(
      context,
      sessionId,
      EgaTimerNotificationModule.BODY_STOPPING,
    )

    if (EgaTimerNotificationModule.dispatchStop(sessionId, pressedAtMs)) return

    val serviceIntent = Intent(context, TimerStopTaskService::class.java).apply {
      action = EgaTimerNotificationModule.ACTION_STOP_TIMER
      putExtra(EgaTimerNotificationModule.EXTRA_SESSION_ID, sessionId)
      putExtra(EgaTimerNotificationModule.EXTRA_PRESSED_AT_MS, pressedAtMs)
    }
    try {
      // The notification action PendingIntent grants a temporary background
      // start allowance on Android 12+.
      context.startService(serviceIntent)
      HeadlessJsTaskService.acquireWakeLockNow(context)
    } catch (_: IllegalStateException) {
      EgaTimerNotificationModule.updateTimerNotificationBody(
        context,
        sessionId,
        EgaTimerNotificationModule.BODY_OPEN_APP_TO_STOP,
      )
    } catch (_: SecurityException) {
      EgaTimerNotificationModule.updateTimerNotificationBody(
        context,
        sessionId,
        EgaTimerNotificationModule.BODY_OPEN_APP_TO_STOP,
      )
    }
  }
}
