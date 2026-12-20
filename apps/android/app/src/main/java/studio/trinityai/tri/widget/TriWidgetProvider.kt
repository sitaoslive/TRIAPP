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
 * C-015: real home-screen widget with quick actions. Shows no sensitive
 * data; every tap opens TRI with a fixed action extra (no caller-supplied
 * routing) and owner auth is still required inside the app.
 */
class TriWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        for (id in ids) {
            val views = RemoteViews(context.packageName, R.layout.widget_tri)
            views.setTextViewText(R.id.widget_title, "TRI — APEX OMNI")
            views.setTextViewText(R.id.widget_body, TriWidgetState().visibleBanner(true, null))
            views.setOnClickPendingIntent(R.id.widget_root, openIntent(context, id, null))
            views.setOnClickPendingIntent(
                R.id.widget_action_briefing,
                openIntent(context, id * 10 + 1, TriWidgetAction.BRIEFING),
            )
            views.setOnClickPendingIntent(
                R.id.widget_action_approvals,
                openIntent(context, id * 10 + 2, TriWidgetAction.APPROVALS),
            )
            views.setOnClickPendingIntent(
                R.id.widget_action_pause,
                openIntent(context, id * 10 + 3, TriWidgetAction.EMERGENCY_PAUSE),
            )
            manager.updateAppWidget(id, views)
        }
    }

    private fun openIntent(context: Context, requestCode: Int, action: TriWidgetAction?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (action != null) putExtra(TriWidgetAction.EXTRA_KEY, action.extraValue)
        }
        return PendingIntent.getActivity(
            context, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
