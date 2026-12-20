package studio.trinityai.tri.model

// Directive Section 59 — Five Primary Destinations
enum class TriDestination(val label: String) {
    HOME("HOME"),
    APEX("APEX"),
    WORKSPACES("WORKSPACES"),
    STUDIO("STUDIO"),
    CONTROL("CONTROL"),
}

sealed interface TriSessionState {
    data object Unauthenticated : TriSessionState
    data class Authenticated(
        val userId: String,
        val activeWorkspaceId: String,
        val activeWorkspaceName: String,
        val bearerToken: String = "",
        val expiresAtEpochSeconds: Long = 0,
        val apiBaseUrl: String = "https://trinityai.studio",
    ) : TriSessionState
}

data class TriUiState(
    val activeDestination: TriDestination = TriDestination.HOME,
    val session: TriSessionState = TriSessionState.Unauthenticated,
    val backendReachable: Boolean = false,
    val advisoryJobId: String? = null,
    val statusDetail: String = "Owner session required (fail-closed).",
)
