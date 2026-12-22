package com.egahouse.widgets

import android.content.Context
import org.json.JSONObject

/**
 * Display-only widget snapshot in private SharedPreferences.
 *
 * Holds no auth tokens: just the JSON the JS side already rendered from
 * TanStack Query state. The widget provider can therefore paint on the home
 * screen with zero JS wakeups, offline included.
 */
object EgaWidgetStore {
  private const val PREFS_NAME = "ega_widget_prefs"
  private const val KEY_SNAPSHOT = "snapshot_v1"

  fun writeSnapshot(context: Context, json: String) {
    prefs(context).edit().putString(KEY_SNAPSHOT, json).apply()
    EgaTimerTileService.requestRefresh(context)
  }

  fun readSnapshot(context: Context): String? =
    prefs(context).getString(KEY_SNAPSHOT, null)

  fun clearSnapshot(context: Context) {
    prefs(context).edit().remove(KEY_SNAPSHOT).apply()
    EgaTimerTileService.requestRefresh(context)
  }

  /**
   * Returns the active timer's task title from the snapshot, or null when the
   * owner is signed out or no timer is running.
   */
  fun readActiveTimerTitle(context: Context): String? {
    val snapshot = readSnapshot(context) ?: return null
    val root = try {
      JSONObject(snapshot)
    } catch (_: Exception) {
      return null
    }
    if (!root.optBoolean("signedIn", false)) return null
    val timer = root.optJSONObject("activeTimer") ?: return null
    val startedAtMs = timer.optLong("startedAtMs", 0L)
    val taskTitle = if (timer.isNull("taskTitle")) "" else timer.optString("taskTitle").trim()
    if (startedAtMs <= 0L || taskTitle.isEmpty()) return null
    return taskTitle
  }

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
