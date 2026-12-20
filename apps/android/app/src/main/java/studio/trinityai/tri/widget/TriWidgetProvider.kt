package studio.trinityai.tri.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import studio.trinityai.tri.MainActivity
import studio.trinityai.tri.R

/**
 * C-015: real home-screen widget. Shows no sensitive data; tap opens TRI
 * (owner auth still required inside the app). Destination is fixed to
 * MainActivity — no caller-supplied routing.
 */
class TriWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        for (id in ids) {
            val views = RemoteViews(context.packageName, R.layout.widget_tri)
            views.setTextViewText(R.id.widget_title, "TRI — APEX OMNI")
            views.setTextViewText(R.id.widget_body, TriWidgetState().visibleBanner(true, null))
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pending = PendingIntent.getActivity(
                context, id, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            views.setOnClickPendingIntent(R.id.widget_root, pending)
            manager.updateAppWidget(id, views)
        }
    }
}
