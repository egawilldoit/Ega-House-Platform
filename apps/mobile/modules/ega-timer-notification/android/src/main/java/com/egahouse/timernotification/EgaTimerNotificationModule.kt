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

  @Volatile
  private var stopObserved: Boolean = false

  override fun definition() = ModuleDefinition {
    Name("EgaTimerNotification")
    Events("onTimerStopPressed", "onTimerNotificationDismissed")

    OnCreate { activeModule = this@EgaTimerNotificationModule }
    OnDestroy {
      stopObserved = false
      if (activeModule === this@EgaTimerNotificationModule) activeModule = null
    }

    OnStartObserving("onTimerStopPressed") { stopObserved = true }
    OnStopObserving("onTimerStopPressed") { stopObserved = false }

    Function("showTimerNotification") { payload: Map<String, Any?> ->
      context?.let { postTimerNotification(it, payload) }
    }

    Function("updateTimerNotification") { payload: Map<String, Any?> ->
      context?.let { postTimerNotification(it, payload) }
    }

    Function("dismissTimerNotification") {
      context?.let {
        NotificationManagerCompat.from(it).cancel(NOTIFICATION_ID)
        clearNotificationState(it)
      }
    }
  }

  private fun postTimerNotification(context: Context, payload: Map<String, Any?>) {
    val sessionId = payload["sessionId"] as? String ?: return
    val title = payload["title"] as? String ?: "Focus timer"
    val body = payload["body"] as? String ?: "Focus session"
    val startedAtMs = (payload["startedAtMs"] as? Number)?.toLong() ?: System.currentTimeMillis()
    val state = StoredNotification(
      sessionId = sessionId,
      title = title,
      body = body,
      startedAtMs = startedAtMs,
    )
    storeNotificationState(context, state)
    showNotification(context, state)
  }

  companion object {
    const val NOTIFICATION_ID = 40192
    const val CHANNEL_ID = "ega_active_timer_v2"
    const val ACTION_STOP_TIMER = "com.egahouse.timernotification.ACTION_STOP_TIMER"
    const val ACTION_DISMISS_TIMER = "com.egahouse.timernotification.ACTION_DISMISS_TIMER"
    const val EXTRA_SESSION_ID = "sessionId"
    const val EXTRA_PRESSED_AT_MS = "pressedAtMs"
    val EGA_COBALT = 0xFF2F4BFF.toInt()

    const val BODY_STOPPING = "Stopping…"
    const val BODY_OPEN_APP_TO_STOP = "Open the app to stop"

    private const val STATE_PREFS = "ega_timer_notification_state"
    private const val KEY_SESSION_ID = "sessionId"
    private const val KEY_TITLE = "title"
    private const val KEY_BODY = "body"
    private const val KEY_STARTED_AT_MS = "startedAtMs"

    @Volatile
    private var activeModule: EgaTimerNotificationModule? = null

    /**
     * Warm path: deliver to JS only while a listener is actually observing the
     * stop event. A stale module whose JS listeners are gone falls through to
     * the headless task service.
     */
    fun dispatchStop(sessionId: String, pressedAtMs: Long): Boolean {
      val module = activeModule ?: return false
      if (!module.stopObserved) return false
      return try {
        module.sendEvent(
          "onTimerStopPressed",
          mapOf(
            "sessionId" to sessionId,
            "pressedAtMs" to pressedAtMs.toDouble(),
          ),
        )
        true
      } catch (_: Exception) {
        false
      }
    }

    /** Swipe-away: record it in JS when the runtime is warm; the server timer keeps running. */
    fun dispatchDismiss(sessionId: String): Boolean {
      val module = activeModule ?: return false
      return try {
        module.sendEvent("onTimerNotificationDismissed", mapOf("sessionId" to sessionId))
        true
      } catch (_: Exception) {
        false
      }
    }

    /**
     * Updates the posted notification body while keeping its session, title,
     * chronometer start, and actions. Safe when the JS runtime/process is dead.
     */
    fun updateTimerNotificationBody(context: Context, sessionId: String, body: String) {
      val state = readNotificationState(context) ?: return
      if (state.sessionId != sessionId) return
      showNotification(context, state, body)
    }

    private fun storeNotificationState(context: Context, state: StoredNotification) {
      context.getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_SESSION_ID, state.sessionId)
        .putString(KEY_TITLE, state.title)
        .putString(KEY_BODY, state.body)
        .putLong(KEY_STARTED_AT_MS, state.startedAtMs)
        .apply()
    }

    private fun readNotificationState(context: Context): StoredNotification? {
      val prefs = context.getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE)
      val sessionId = prefs.getString(KEY_SESSION_ID, null) ?: return null
      val startedAtMs = prefs.getLong(KEY_STARTED_AT_MS, 0L)
      if (startedAtMs <= 0L) return null
      return StoredNotification(
        sessionId = sessionId,
        title = prefs.getString(KEY_TITLE, null) ?: "Focus timer",
        body = prefs.getString(KEY_BODY, null) ?: "Focus session",
        startedAtMs = startedAtMs,
      )
    }

    private fun clearNotificationState(context: Context) {
      context.getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE)
        .edit()
        .clear()
        .apply()
    }

    private fun showNotification(
      context: Context,
      state: StoredNotification,
      bodyOverride: String? = null,
    ) {
      ensureChannel(context)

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
          putExtra(EXTRA_SESSION_ID, state.sessionId)
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val dismissIntent = PendingIntent.getBroadcast(
        context,
        2,
        Intent(context, TimerDismissReceiver::class.java).apply {
          action = ACTION_DISMISS_TIMER
          putExtra(EXTRA_SESSION_ID, state.sessionId)
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_stat_ega_timer)
        .setColor(EGA_COBALT)
        .setSubText("Focus")
        .setContentTitle(state.title)
        .setContentText(bodyOverride ?: state.body)
        .setShowWhen(true)
        .setUsesChronometer(true)
        .setChronometerCountDown(false)
        .setWhen(state.startedAtMs)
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
  }
}

private data class StoredNotification(
  val sessionId: String,
  val title: String,
  val body: String,
  val startedAtMs: Long,
)
