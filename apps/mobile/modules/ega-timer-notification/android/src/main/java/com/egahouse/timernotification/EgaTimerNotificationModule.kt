package com.egahouse.timernotification

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Ongoing chronometer notification for the focus timer.
 *
 * Deliberately NOT a foreground service: a plain ongoing notification avoids
 * Android 14-16 FGS type and timeout failures. The elapsed time is rendered by
 * the platform from `startedAtMs`, so JS never ticks the notification.
 */
class EgaTimerNotificationModule : Module() {
  private val context: Context?
    get() = appContext.reactContext

  override fun definition() = ModuleDefinition {
    Name("EgaTimerNotification")
    Events("onTimerStopPressed", "onTimerNotificationDismissed")

    OnCreate { activeModule = this@EgaTimerNotificationModule }
    OnDestroy {
      if (activeModule === this@EgaTimerNotificationModule) activeModule = null
    }

    Function("showTimerNotification") { payload: Map<String, Any?> ->
      context?.let { postTimerNotification(it, payload) }
    }

    Function("updateTimerNotification") { payload: Map<String, Any?> ->
      context?.let { postTimerNotification(it, payload) }
    }

    Function("dismissTimerNotification") {
      context?.let { NotificationManagerCompat.from(it).cancel(NOTIFICATION_ID) }
    }
  }

  private fun postTimerNotification(context: Context, payload: Map<String, Any?>) {
    ensureChannel(context)

    val sessionId = payload["sessionId"] as? String ?: return
    val title = payload["title"] as? String ?: "Focus timer"
    val body = payload["body"] as? String ?: "Focus session"
    val startedAtMs = (payload["startedAtMs"] as? Number)?.toLong() ?: System.currentTimeMillis()

    val openIntent = PendingIntent.getActivity(
      context,
      0,
      launchIntent(context, "egahouse://timer"),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val stopIntent = PendingIntent.getBroadcast(
      context,
      1,
      Intent(context, TimerStopReceiver::class.java).apply {
        action = ACTION_STOP_TIMER
        putExtra(EXTRA_SESSION_ID, sessionId)
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val dismissIntent = PendingIntent.getBroadcast(
      context,
      2,
      Intent(context, TimerDismissReceiver::class.java).apply {
        action = ACTION_DISMISS_TIMER
        putExtra(EXTRA_SESSION_ID, sessionId)
      },
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_ega_timer)
      .setColor(EGA_COBALT)
      .setSubText("Focus")
      .setContentTitle(title)
      .setContentText(body)
      .setShowWhen(true)
      .setUsesChronometer(true)
      .setChronometerCountDown(false)
      .setWhen(startedAtMs)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setContentIntent(openIntent)
      .setDeleteIntent(dismissIntent)
      .addAction(0, "Stop", stopIntent)

    requestPromotedOngoing(builder)

    val notificationsAllowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
      ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.POST_NOTIFICATIONS,
      ) == PackageManager.PERMISSION_GRANTED
    if (!notificationsAllowed) return

    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build())
    } catch (_: SecurityException) {
      // Permission can be revoked between the check and notify.
    }
  }

  /**
   * Android 16+ Live Update promotion. Reflection keeps the module compiling
   * against older AndroidX Core versions and on older SDKs.
   */
  private fun requestPromotedOngoing(builder: NotificationCompat.Builder) {
    if (Build.VERSION.SDK_INT < 36) return
    try {
      val method = builder.javaClass.getMethod(
        "setRequestPromotedOngoing",
        Boolean::class.javaPrimitiveType,
      )
      method.invoke(builder, true)
    } catch (_: Throwable) {
      // No promoted-ongoing API on this AndroidX Core: plain ongoing notification.
    }
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return

    val channel = NotificationChannel(
      CHANNEL_ID,
      "Active timer",
      NotificationManager.IMPORTANCE_DEFAULT,
    ).apply {
      description = "Ongoing focus timer"
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    manager.createNotificationChannel(channel)
  }

  private fun launchIntent(context: Context, uri: String): Intent {
    val parsed = Uri.parse(uri)
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: Intent(Intent.ACTION_VIEW, parsed)
    intent.data = parsed
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    return intent
  }

  companion object {
    const val NOTIFICATION_ID = 40192
    const val CHANNEL_ID = "ega_active_timer_v2"
    const val ACTION_STOP_TIMER = "com.egahouse.timernotification.ACTION_STOP_TIMER"
    const val ACTION_DISMISS_TIMER = "com.egahouse.timernotification.ACTION_DISMISS_TIMER"
    const val EXTRA_SESSION_ID = "sessionId"
    val EGA_COBALT = 0xFF2F4BFF.toInt()

    @Volatile
    private var activeModule: EgaTimerNotificationModule? = null

    /** Returns false when no JS runtime is active, so the receiver can deep-link. */
    fun dispatchStop(sessionId: String): Boolean {
      val module = activeModule ?: return false
      module.sendEvent("onTimerStopPressed", mapOf("sessionId" to sessionId))
      return true
    }

    /** Swipe-away: record it in JS when the runtime is warm; the server timer keeps running. */
    fun dispatchDismiss(sessionId: String): Boolean {
      val module = activeModule ?: return false
      module.sendEvent("onTimerNotificationDismissed", mapOf("sessionId" to sessionId))
      return true
    }
  }
}
