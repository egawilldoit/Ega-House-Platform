package com.egahouse.widgets

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Quick Settings tile for the focus timer. Mirrors the widget snapshot: active
 * with the task title while a timer runs, otherwise inactive with "Start".
 */
class EgaTimerTileService : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    updateTile()
  }

  override fun onClick() {
    super.onClick()
    val timerRunning = EgaWidgetStore.readActiveTimerTitle(this) != null
    val uri = if (timerRunning) {
      "egahouse://timer"
    } else {
      "egahouse://timer?continue=1"
    }
    if (isLocked) {
      unlockAndRun { openUri(uri) }
    } else {
      openUri(uri)
    }
  }

  private fun updateTile() {
    val tile = qsTile ?: return
    val activeTimerTitle = EgaWidgetStore.readActiveTimerTitle(this)
    if (activeTimerTitle != null) {
      tile.state = Tile.STATE_ACTIVE
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        tile.setSubtitle(activeTimerTitle)
      }
    } else {
      tile.state = Tile.STATE_INACTIVE
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        tile.setSubtitle(getString(R.string.ega_timer_tile_start))
      }
    }
    tile.updateTile()
  }

  @Suppress("DEPRECATION")
  private fun openUri(uri: String) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val requestCode = if (uri.contains("continue=1")) REQUEST_CONTINUE else REQUEST_OPEN
      val pendingIntent = PendingIntent.getActivity(
        this,
        requestCode,
        launchIntent(uri),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      startActivityAndCollapse(pendingIntent)
    } else {
      startActivityAndCollapse(launchIntent(uri))
    }
  }

  private fun launchIntent(uri: String): Intent {
    val parsed = Uri.parse(uri)
    val intent = packageManager.getLaunchIntentForPackage(packageName)
      ?: Intent(Intent.ACTION_VIEW, parsed)
    intent.action = Intent.ACTION_VIEW
    intent.data = parsed
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    return intent
  }

  companion object {
    private const val REQUEST_OPEN = 920
    private const val REQUEST_CONTINUE = 921

    /** Ask the system to refresh the tile after the widget snapshot changes. */
    fun requestRefresh(context: Context) {
      try {
        TileService.requestListeningState(
          context,
          ComponentName(context, EgaTimerTileService::class.java),
        )
      } catch (_: Exception) {
        // Quick Settings tiles are unavailable on this device.
      }
    }
  }
}
