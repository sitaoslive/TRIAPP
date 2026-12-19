package studio.trinityai.tri.widget

/**
 * Master Directive Part X (Section 23):
 * Home Screen Quick-Action Widget & Optional Floating Companion contract.
 * Lock-screen privacy enforced: never displays sensitive revenue or legal data when locked.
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
