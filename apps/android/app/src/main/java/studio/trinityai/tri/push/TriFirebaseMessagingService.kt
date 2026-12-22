package studio.trinityai.tri.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import studio.trinityai.tri.MainActivity

/**
 * C-015: FCM push, fail-closed without owner Firebase configuration.
 *
 * No google-services.json is committed (owner must supply it from their
 * Firebase project; see apps/android/README.md). Without it FirebaseApp has
 * zero apps, [TriPushRegistrar.availability] reports
 * UNAVAILABLE_NO_GOOGLE_SERVICES, and no token/push is faked. Payload text is
 * never displayed: only allowlisted types map to fixed, non-sensitive copy.
 */
data class PushNotice(val type: String, val title: String, val body: String)

object TriPushPolicy {
    private val copy: Map<String, Pair<String, String>> = mapOf(
        "approval_pending" to ("TRI — Approval pending" to "Open TRI to review. Details stay inside the app."),
        "mission_completed" to ("TRI — Mission completed" to "Open TRI to view the verified result."),
        "emergency_alert" to ("TRI — Emergency alert" to "Open TRI now. Paid operations may be halted."),
        "briefing_ready" to ("TRI — Briefing ready" to "Your APEX briefing is ready inside TRI."),
    )

    fun sanitize(data: Map<String, String>): PushNotice? {
        val type = data["type"] ?: return null
        val (title, body) = copy[type] ?: return null
        return PushNotice(type, title, body)
    }
}

enum class PushAvailability { READY, UNAVAILABLE_NO_GOOGLE_SERVICES }

object TriPushRegistrar {
    fun availability(firebaseAppCount: Int): PushAvailability =
        if (firebaseAppCount > 0) PushAvailability.READY else PushAvailability.UNAVAILABLE_NO_GOOGLE_SERVICES

    fun availability(context: Context): PushAvailability =
        availability(FirebaseApp.getApps(context).size)

    /** Locally stored FCM token (registered with server after login). */
    fun storedToken(context: Context): String? =
        context.getSharedPreferences("tri_push", Context.MODE_PRIVATE)
            .getString("fcm_token", null)?.takeIf { it.isNotBlank() }
}

class TriFirebaseMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        // Stored locally; MainActivity registers it with
        // POST /v1/devices/push-token after owner login (hash-only server
        // storage). Without a session nothing is sent — never faked.
        getSharedPreferences("tri_push", Context.MODE_PRIVATE)
            .edit().putString("fcm_token", token).apply()
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val notice = TriPushPolicy.sanitize(message.data) ?: return
        if (android.os.Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val manager = getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "TRI alerts", NotificationManager.IMPORTANCE_DEFAULT),
        )
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pending = PendingIntent.getActivity(
            this, notice.type.hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(notice.title)
            .setContentText(notice.body)
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build()
        manager.notify(notice.type.hashCode(), notification)
    }

    private companion object {
        const val CHANNEL_ID = "tri_alerts"
    }
}
