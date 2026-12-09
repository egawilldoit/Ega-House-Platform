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
      val ctx = context
      val manager = ctx?.let { AppWidgetManager.getInstance(it) }
      val component = ctx?.let { ComponentName(it, EgaTodayWidgetProvider::class.java) }
      if (
        ctx != null &&
        manager != null &&
        component != null &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        manager.isRequestPinAppWidgetSupported
      ) {
        manager.requestPinAppWidget(component, null, null)
      } else {
        false
      }
    }
  }
}
