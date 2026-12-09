package com.egahouse.widgets

import android.content.Context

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
  }

  fun readSnapshot(context: Context): String? =
    prefs(context).getString(KEY_SNAPSHOT, null)

  fun clearSnapshot(context: Context) {
    prefs(context).edit().remove(KEY_SNAPSHOT).apply()
  }

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
