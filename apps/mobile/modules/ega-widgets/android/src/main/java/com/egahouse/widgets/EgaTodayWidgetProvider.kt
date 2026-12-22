package com.egahouse.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject

/**
 * "EGA House Today" home-screen widget.
 *
 * Renders only the display-only JSON snapshot in [EgaWidgetStore]. The active
 * timer is a native [android.widget.Chronometer], so it counts up with zero
 * JS wakeups, network calls, or foreground service.
 */
class EgaTodayWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (appWidgetId in appWidgetIds) {
      updateAppWidget(context, appWidgetManager, appWidgetId)
    }
  }

  companion object {
    private const val MAX_ROWS = 4

    private val ROW_IDS = intArrayOf(
      R.id.widget_task_row_0,
      R.id.widget_task_row_1,
      R.id.widget_task_row_2,
      R.id.widget_task_row_3,
    )
    private val DOT_IDS = intArrayOf(
      R.id.widget_task_dot_0,
      R.id.widget_task_dot_1,
      R.id.widget_task_dot_2,
      R.id.widget_task_dot_3,
    )
    private val TITLE_IDS = intArrayOf(
      R.id.widget_task_title_0,
      R.id.widget_task_title_1,
      R.id.widget_task_title_2,
      R.id.widget_task_title_3,
    )
    private val META_IDS = intArrayOf(
      R.id.widget_task_meta_0,
      R.id.widget_task_meta_1,
      R.id.widget_task_meta_2,
      R.id.widget_task_meta_3,
    )

    fun refreshAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, EgaTodayWidgetProvider::class.java)
      val ids = manager.getAppWidgetIds(component)
      if (ids.isEmpty()) return
      for (appWidgetId in ids) {
        updateAppWidget(context, manager, appWidgetId)
      }
    }

    fun updateAppWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetId: Int,
    ) {
      val views = buildRemoteViews(context)
      appWidgetManager.updateAppWidget(appWidgetId, views)
    }

    private fun buildRemoteViews(context: Context): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.ega_today_widget)
      val snapshot = EgaWidgetStore.readSnapshot(context)?.let { parseSnapshot(it) }

      if (snapshot == null || !snapshot.signedIn) {
        renderSignedOut(context, views)
        return views
      }

      renderSignedIn(context, views, snapshot)
      return views
    }

    private fun renderSignedOut(context: Context, views: RemoteViews) {
      views.setTextViewText(R.id.widget_subtitle, "")
      views.setViewVisibility(R.id.widget_subtitle, View.GONE)
      views.setViewVisibility(R.id.widget_actions, View.GONE)
      views.setViewVisibility(R.id.widget_timer_strip, View.GONE)
      views.setViewVisibility(R.id.widget_timer_idle, View.GONE)
      views.setViewVisibility(R.id.widget_empty_state, View.VISIBLE)
      views.setTextViewText(R.id.widget_empty_state, "Sign in to view today's tasks")
      for (rowId in ROW_IDS) views.setViewVisibility(rowId, View.GONE)
      views.setOnClickPendingIntent(
        R.id.widget_root,
        deepLinkPendingIntent(context, "egahouse://tasks", 900),
      )
    }

    private fun renderSignedIn(context: Context, views: RemoteViews, snapshot: Snapshot) {
      val totalDue = snapshot.overdueCount + snapshot.todayCount
      var subtitle = if (totalDue == 0) "All clear" else "$totalDue due"
      if (snapshot.queuedCount > 0) subtitle += " · ${snapshot.queuedCount} queued"
      views.setTextViewText(R.id.widget_subtitle, subtitle)
      views.setViewVisibility(R.id.widget_subtitle, View.VISIBLE)
      views.setViewVisibility(R.id.widget_actions, View.VISIBLE)
      views.setOnClickPendingIntent(
        R.id.widget_add_task,
        deepLinkPendingIntent(context, "egahouse://tasks/new", 901),
      )
      views.setOnClickPendingIntent(
        R.id.widget_add_note,
        deepLinkPendingIntent(context, "egahouse://notes/new", 902),
      )
      views.setOnClickPendingIntent(
        R.id.widget_root,
        deepLinkPendingIntent(context, "egahouse://tasks", 900),
      )

      renderTimerStrip(context, views, snapshot.activeTimer)
      renderTaskRows(context, views, snapshot)

      if (snapshot.tasks.isEmpty()) {
        views.setViewVisibility(R.id.widget_empty_state, View.VISIBLE)
        views.setTextViewText(R.id.widget_empty_state, "All clear for today")
      } else {
        views.setViewVisibility(R.id.widget_empty_state, View.GONE)
      }
    }

    private fun renderTimerStrip(context: Context, views: RemoteViews, timer: ActiveTimer?) {
      if (timer == null) {
        views.setViewVisibility(R.id.widget_timer_strip, View.GONE)
        views.setViewVisibility(R.id.widget_timer_idle, View.VISIBLE)
        val continueIntent = deepLinkPendingIntent(
          context,
          "egahouse://timer?continue=1",
          904,
        )
        views.setOnClickPendingIntent(R.id.widget_timer_idle, continueIntent)
        views.setOnClickPendingIntent(R.id.widget_timer_continue, continueIntent)
        return
      }
      views.setViewVisibility(R.id.widget_timer_idle, View.GONE)
      views.setViewVisibility(R.id.widget_timer_strip, View.VISIBLE)
      views.setTextViewText(R.id.widget_timer_title, timer.taskTitle)
      val elapsedAtStart = (System.currentTimeMillis() - timer.startedAtMs).coerceAtLeast(0L)
      val base = SystemClock.elapsedRealtime() - elapsedAtStart
      views.setChronometer(R.id.widget_timer_chronometer, base, null, true)
      views.setOnClickPendingIntent(
        R.id.widget_timer_strip,
        deepLinkPendingIntent(context, "egahouse://timer", 903),
      )
    }

    private fun renderTaskRows(context: Context, views: RemoteViews, snapshot: Snapshot) {
      for (index in 0 until MAX_ROWS) {
        val task = snapshot.tasks.getOrNull(index)
        if (task == null) {
          views.setViewVisibility(ROW_IDS[index], View.GONE)
          continue
        }
        views.setViewVisibility(ROW_IDS[index], View.VISIBLE)
        views.setImageViewResource(
          DOT_IDS[index],
          if (task.overdue) R.drawable.ega_dot_overdue else R.drawable.ega_dot_today,
        )
        views.setTextViewText(TITLE_IDS[index], task.title)
        val project = task.projectName?.trim().takeUnless { it.isNullOrEmpty() }
        views.setTextViewText(
          META_IDS[index],
          if (project != null) {
            "${if (task.overdue) "Overdue" else "Today"} · $project"
          } else {
            if (task.overdue) "Overdue" else "Today"
          },
        )
        views.setOnClickPendingIntent(
          ROW_IDS[index],
          deepLinkPendingIntent(context, "egahouse://tasks", 910 + index),
        )
      }
    }

    private fun parseSnapshot(json: String): Snapshot {
      val root = try {
        JSONObject(json)
      } catch (_: Exception) {
        return Snapshot(signedIn = false)
      }
      if (!root.optBoolean("signedIn", false)) return Snapshot(signedIn = false)

      val tasksJson: JSONArray = root.optJSONArray("tasks") ?: JSONArray()
      val tasks = ArrayList<TaskItem>()
      for (index in 0 until minOf(tasksJson.length(), MAX_ROWS)) {
        val item = tasksJson.optJSONObject(index) ?: continue
        // isNull guard: optString alone can surface the literal "null".
        val title = if (item.isNull("title")) "" else item.optString("title").trim()
        if (title.isEmpty()) continue
        tasks.add(
          TaskItem(
            title = title,
            overdue = item.optBoolean("overdue", false),
            projectName = if (item.isNull("projectName")) {
              null
            } else {
              item.optString("projectName").trim().takeUnless { it.isEmpty() }
            },
          ),
        )
      }

      val timerJson = root.optJSONObject("activeTimer")
      val timer = timerJson?.let {
        val startedAtMs = it.optLong("startedAtMs", 0L)
        val taskTitle = if (it.isNull("taskTitle")) "" else it.optString("taskTitle").trim()
        if (startedAtMs > 0 && taskTitle.isNotEmpty()) {
          ActiveTimer(taskTitle = taskTitle, startedAtMs = startedAtMs)
        } else {
          null
        }
      }

      return Snapshot(
        signedIn = true,
        overdueCount = root.optInt("overdueCount", 0).coerceAtLeast(0),
        todayCount = root.optInt("todayCount", 0).coerceAtLeast(0),
        queuedCount = root.optInt("queuedCount", 0).coerceAtLeast(0),
        activeTimer = timer,
        tasks = tasks,
      )
    }

    private fun deepLinkPendingIntent(context: Context, uri: String, requestCode: Int): PendingIntent {
      val parsed = Uri.parse(uri)
      val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?: Intent(Intent.ACTION_VIEW, parsed)
      intent.action = Intent.ACTION_VIEW
      intent.data = parsed
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      return PendingIntent.getActivity(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
  }

  private data class Snapshot(
    val signedIn: Boolean,
    val overdueCount: Int = 0,
    val todayCount: Int = 0,
    val queuedCount: Int = 0,
    val activeTimer: ActiveTimer? = null,
    val tasks: List<TaskItem> = emptyList(),
  )

  private data class TaskItem(
    val title: String,
    val overdue: Boolean,
    val projectName: String?,
  )

  private data class ActiveTimer(
    val taskTitle: String,
    val startedAtMs: Long,
  )
}
