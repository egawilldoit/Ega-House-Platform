package com.egahouse.widgets

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JS bridge for the home-screen widget: snapshot in, refresh out. */
class EgaWidgetsModule : Module() {
  private val context: Context?
    get() = appContext.reactContext

  override fun definition() = ModuleDefinition {
    Name("EgaWidgets")

    Function("setWidgetSnapshot") { snapshotJson: String ->
      context?.let { ctx ->
        EgaWidgetStore.writeSnapshot(ctx, snapshotJson)
        EgaTodayWidgetProvider.refreshAll(ctx)
      }
    }

    Function("clearWidgetSnapshot") {
      context?.let { ctx ->
        EgaWidgetStore.clearSnapshot(ctx)
        EgaTodayWidgetProvider.refreshAll(ctx)
      }
    }

    Function("requestPinWidget") {
      val ctx = context ?: return@Function false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@Function false
      val manager = AppWidgetManager.getInstance(ctx)
      if (!manager.isRequestPinAppWidgetSupported) return@Function false
      val component = ComponentName(ctx, EgaTodayWidgetProvider::class.java)
      manager.requestPinAppWidget(component, null, null)
    }
  }
}
