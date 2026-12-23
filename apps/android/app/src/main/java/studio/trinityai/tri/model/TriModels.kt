package studio.trinityai.tri.model

// Directive Section 59 — Primary Destinations (Partition D adds REVENUE + QUANT)
enum class TriDestination(val label: String) {
    HOME("Today"),
    APEX("Talk to Muse"),
    WORKSPACES("Businesses"),
    STUDIO("Approvals"),
    CONTROL("Safety"),
    REVENUE("Money"),
    QUANT("Trading (paper)"),
}

sealed interface TriSessionState {
    data object Unauthenticated : TriSessionState
    data class Authenticated(
        val userId: String,
        val activeWorkspaceId: String,
        val activeWorkspaceName: String,
        val bearerToken: String = "",
        val apiBaseUrl: String = "https://trinityai.studio",
        /** C-021: 0 = unknown expiry; expired sessions must re-login. */
        val expiresAtEpochMs: Long = 0L,
    ) : TriSessionState {
        fun isExpired(nowEpochMs: Long = System.currentTimeMillis()): Boolean =
            expiresAtEpochMs in 1..nowEpochMs

        // C-021: token must never appear in logs via toString().
        override fun toString(): String =
            "Authenticated(userId=$userId, activeWorkspaceId=$activeWorkspaceId, " +
                "activeWorkspaceName=$activeWorkspaceName, bearerToken=<redacted>, " +
                "apiBaseUrl=$apiBaseUrl, expiresAtEpochMs=$expiresAtEpochMs)"
    }
}

data class TriUiState(
    val activeDestination: TriDestination = TriDestination.HOME,
    val session: TriSessionState = TriSessionState.Unauthenticated,
    val backendReachable: Boolean = false,
    val statusDetail: String = "Sign in to continue.",
)
