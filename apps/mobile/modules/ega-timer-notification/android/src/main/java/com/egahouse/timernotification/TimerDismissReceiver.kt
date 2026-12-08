package com.egahouse.timernotification

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Handles a swipe-away of the ongoing timer notification. It is not a Stop:
 * the session keeps running and the foreground reconcile simply avoids
 * re-posting the notification for this session.
 */
class TimerDismissReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != EgaTimerNotificationModule.ACTION_DISMISS_TIMER) return
    val sessionId = intent.getStringExtra(EgaTimerNotificationModule.EXTRA_SESSION_ID) ?: return
    EgaTimerNotificationModule.dispatchDismiss(sessionId)
  }
}
