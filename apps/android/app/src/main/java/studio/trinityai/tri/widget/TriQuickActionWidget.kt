package studio.trinityai.tri.widget

import studio.trinityai.tri.model.TriDestination

/**
 * C-015: home-screen widget state + quick actions.
 * Lock-screen privacy: never displays sensitive revenue or legal data.
 * Every action requires an authenticated owner session inside the app —
 * the widget itself performs no side effect (fail-closed).
 */
data class TriWidgetState(
    val companionEnabled: Boolean = false,
    val showSensitiveOnLockScreen: Boolean = false,
    val quickActions: List<String> = listOf(
        "Voice APEX Briefing",
        "Check Pending Approvals",
        "Emergency Pause Paid Ops",
    ),
) {
    fun visibleBanner(isDeviceLocked: Boolean, executiveSummary: String?): String {
        if (isDeviceLocked && !showSensitiveOnLockScreen) {
            return "TRI — Unlock with biometrics to view APEX executive briefing."
        }
        return executiveSummary ?: "TRI ready. Tap to request live APEX briefing."
    }
}

enum class TriWidgetAction(
    val extraValue: String,
    val destination: TriDestination,
    val requiresAuth: Boolean = true,
) {
    BRIEFING("briefing", TriDestination.HOME),
    APPROVALS("approvals", TriDestination.CONTROL),
    EMERGENCY_PAUSE("emergency_pause", TriDestination.CONTROL),
    ;

    companion object {
        const val EXTRA_KEY = "tri_widget_action"

        fun fromExtra(value: String?): TriWidgetAction? =
            entries.firstOrNull { it.extraValue == value }
    }
}
