package com.egahouse.timernotification

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * Handles the notification Stop action. A warm JS runtime receives the event;
 * a cold start falls back to the `egahouse://timer` deep link.
 */
class TimerStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != EgaTimerNotificationModule.ACTION_STOP_TIMER) return
    val sessionId = intent.getStringExtra(EgaTimerNotificationModule.EXTRA_SESSION_ID) ?: return

    if (EgaTimerNotificationModule.dispatchStop(sessionId)) return

    val deepLink = Intent(
      Intent.ACTION_VIEW,
      Uri.parse("egahouse://timer?stopSessionId=${Uri.encode(sessionId)}"),
    ).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    context.startActivity(deepLink)
  }
}
