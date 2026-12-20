package studio.trinityai.tri

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.runtime.getValue
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.util.concurrent.Executors
import studio.trinityai.tri.model.TriDestination
import studio.trinityai.tri.model.TriSessionState
import studio.trinityai.tri.model.TriUiState
import studio.trinityai.tri.network.TriApiClient
import studio.trinityai.tri.theme.EditorialWhite
import studio.trinityai.tri.theme.TrinityBlack
import studio.trinityai.tri.theme.TrinityGraphite
import studio.trinityai.tri.theme.TrinityOrange
import studio.trinityai.tri.theme.TrinitySmoke
import studio.trinityai.tri.theme.TrinityTheme
import studio.trinityai.tri.push.PushAvailability
import studio.trinityai.tri.push.TriPushRegistrar
import studio.trinityai.tri.security.BiometricDecision
import studio.trinityai.tri.security.BiometricGate
import studio.trinityai.tri.security.BiometricPolicy
import studio.trinityai.tri.security.SecureSessionStore
import studio.trinityai.tri.ui.TriDestinationContent
import studio.trinityai.tri.widget.TriWidgetAction
import studio.trinityai.tri.worker.TriSyncScheduler

/**
 * C-015: FragmentActivity (required by BiometricPrompt). On launch, a stored
 * owner session is unlocked only after biometric/device-credential success;
 * otherwise the app stays locked (fail-closed). Widget actions land here as a
 * fixed extra and never execute side effects without an authenticated session.
 */
class MainActivity : FragmentActivity() {
    private val sessionState = mutableStateOf<TriSessionState>(TriSessionState.Unauthenticated)
    private val statusState = mutableStateOf("Owner session required (fail-closed).")
    private val destinationState = mutableStateOf(TriDestination.HOME)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestNotificationPermissionIfNeeded()
        handleWidgetAction(intent?.getStringExtra(TriWidgetAction.EXTRA_KEY))
        tryUnlockStoredSession()
        setContent {
            TrinityTheme {
                TriShell(sessionState, statusState, destinationState)
            }
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
        }
    }

    private fun handleWidgetAction(extra: String?) {
        val action = TriWidgetAction.fromExtra(extra) ?: return
        destinationState.value = action.destination
        statusState.value = when (action) {
            TriWidgetAction.BRIEFING -> "Widget: briefing requested — owner unlock required."
            TriWidgetAction.APPROVALS -> "Widget: approvals requested — owner unlock required."
            TriWidgetAction.EMERGENCY_PAUSE ->
                "Widget: emergency pause requested — confirm inside TRI after owner unlock. Nothing executed yet."
        }
    }

    private fun tryUnlockStoredSession() {
        val token = SecureSessionStore(this).load()
        val gate = BiometricGate(this)
        when (BiometricPolicy.decide(token != null, gate.availability())) {
            BiometricDecision.NO_STORED_SESSION -> {
                val push = TriPushRegistrar.availability(this)
                statusState.value = if (push == PushAvailability.UNAVAILABLE_NO_GOOGLE_SERVICES) {
                    "Owner session required (fail-closed). Push unavailable: google-services.json not configured."
                } else {
                    "Owner session required (fail-closed)."
                }
            }
            BiometricDecision.FAIL_CLOSED_UNAVAILABLE ->
                statusState.value = "Stored session locked: biometric/device credential unavailable (fail-closed)."
            BiometricDecision.PROMPT -> gate.authenticate(
                onSuccess = {
                    val meta = getSharedPreferences("tri_session_meta", MODE_PRIVATE)
                    val workspaceId = meta.getString("workspace_id", null)
                    val workspaceName = meta.getString("workspace_name", null)
                    val apiBaseUrl = meta.getString("api_base_url", null)
                    if (token.isNullOrBlank() || workspaceId.isNullOrBlank() || apiBaseUrl.isNullOrBlank()) {
                        statusState.value = "Stored session incomplete (fail-closed). Login required."
                    } else {
                        sessionState.value = TriSessionState.Authenticated(
                            userId = meta.getString("user_id", "owner") ?: "owner",
                            activeWorkspaceId = workspaceId,
                            activeWorkspaceName = workspaceName ?: workspaceId,
                            bearerToken = token,
                            apiBaseUrl = apiBaseUrl,
                        )
                        statusState.value = "Owner session unlocked with biometrics."
                        TriSyncScheduler.enqueue(this, apiBaseUrl)
                    }
                },
                onError = { message ->
                    statusState.value = "Biometric unlock failed (fail-closed): $message"
                },
            )
        }
    }
}

@Composable
fun TriShell(
    sessionState: MutableState<TriSessionState>,
    statusState: MutableState<String>,
    destinationState: MutableState<TriDestination>,
) {
    var state by remember {
        mutableStateOf(
            TriUiState(
                activeDestination = destinationState.value,
                session = sessionState.value,
                statusDetail = statusState.value,
            ),
        )
    }
    // Reflect biometric unlock / widget navigation arriving after first composition.
    if (state.session != sessionState.value || state.activeDestination != destinationState.value) {
        state = state.copy(session = sessionState.value, activeDestination = destinationState.value)
    }
    val networkExecutor = remember { Executors.newSingleThreadExecutor() }
    // C-021: executor is shut down with the composition, never leaked.
    DisposableEffect(networkExecutor) { onDispose { networkExecutor.shutdownNow() } }
    val appContext = LocalContext.current
    val mainHandler = remember { Handler(Looper.getMainLooper()) }

    Scaffold(
        containerColor = TrinityBlack,
        bottomBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(TrinityGraphite)
                    .padding(horizontal = 8.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                TriDestination.entries.forEach { dest ->
                    val selected = state.activeDestination == dest
                    Button(
                        modifier = Modifier.semantics { selected = state.activeDestination == dest },
                        onClick = { state = state.copy(activeDestination = dest) },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (selected) TrinityOrange else TrinityBlack,
                            contentColor = if (selected) TrinityBlack else TrinitySmoke,
                        ),
                    ) {
                        Text(text = dest.label, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        },
    ) { paddingValues ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingValues)
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(
                text = "TRI — APEX OMNI",
                color = EditorialWhite,
                style = MaterialTheme.typography.headlineMedium,
            )
            val contextLabel = when (val s = state.session) {
                is TriSessionState.Unauthenticated -> "Workspace: Locked (Owner Auth Required)"
                is TriSessionState.Authenticated -> "Workspace: ${s.activeWorkspaceName}"
            }
            Text(text = contextLabel, color = TrinitySmoke)
            val activeSession = state.session as? TriSessionState.Authenticated
            if (activeSession != null) {
                if (activeSession.expiresAtEpochMs > 0) {
                    Text(
                        text = "Session expires at " +
                            java.text.SimpleDateFormat("HH:mm", java.util.Locale.US)
                                .format(java.util.Date(activeSession.expiresAtEpochMs)),
                        color = TrinitySmoke,
                    )
                }
                Button(onClick = {
                    // C-021 logout: wipe encrypted session + in-memory state.
                    SecureSessionStore(appContext).clear()
                    sessionState.value = TriSessionState.Unauthenticated
                    state = state.copy(
                        session = TriSessionState.Unauthenticated,
                        statusDetail = "Logged out. Owner session required (fail-closed).",
                    )
                }) { Text(text = "Log out") }
            }

            TriDestinationContent(
                state = state,
                onRequestAction = { actionLabel ->
                    val currentSession = state.session
                    if (currentSession !is TriSessionState.Authenticated) {
                        state = state.copy(
                            statusDetail = "Blocked ($actionLabel): Owner biometric authentication required.",
                        )
                    } else if (currentSession.isExpired()) {
                        SecureSessionStore(appContext).clear()
                        sessionState.value = TriSessionState.Unauthenticated
                        state = state.copy(
                            session = TriSessionState.Unauthenticated,
                            statusDetail = "Session expired; log in again (fail-closed).",
                        )
                    } else if (currentSession.bearerToken.isBlank()) {
                        state = state.copy(
                            statusDetail = "Blocked ($actionLabel): Authenticated bearer token missing.",
                        )
                    } else {
                        state = state.copy(statusDetail = "Executing ($actionLabel) against backend...")
                        networkExecutor.execute {
                            val client = TriApiClient(currentSession.apiBaseUrl)
                            val resultText = try {
                                val (status, body) = when {
                                    actionLabel.contains("Wealth", ignoreCase = true) ->
                                        client.fetchWealthCenter(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                    actionLabel.contains("Inbox", ignoreCase = true) ->
                                        client.fetchUniversalInbox(currentSession.activeWorkspaceId, true, currentSession.bearerToken)
                                    actionLabel.contains("Control", ignoreCase = true) || actionLabel.contains("DR", ignoreCase = true) ->
                                        client.fetchDisasterRecoveryStatus(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                    else ->
                                        client.sendApexCommand(currentSession.activeWorkspaceId, actionLabel, currentSession.bearerToken)
                                }
                                // C-021: never render raw backend body (may hold sensitive data).
                                if (status in 200..299) {
                                    "Verified (HTTP $status) [$actionLabel]"
                                } else {
                                    "Rejected (HTTP $status) [$actionLabel]"
                                }
                            } catch (ex: Exception) {
                                "Backend unreachable [$actionLabel]: ${ex.message ?: ex.javaClass.simpleName}"
                            }
                            mainHandler.post {
                                state = state.copy(
                                    backendReachable = resultText.startsWith("Verified"),
                                    statusDetail = resultText,
                                )
                            }
                        }
                    }
                },
            )
        }
    }
}
