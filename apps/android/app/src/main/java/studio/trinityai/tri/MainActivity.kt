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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.ui.text.input.PasswordVisualTransformation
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
import studio.trinityai.tri.security.TriSessionLogic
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
                            expiresAtEpochMs = meta.getLong("expires_at_epoch_ms", 0L),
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
                    // C-021 refresh with rotation (old token revoked server-side).
                    val current = activeSession
                    networkExecutor.execute {
                        val result = try {
                            val client = TriApiClient(current.apiBaseUrl)
                            val (status, body) = client.refreshSession(current.bearerToken)
                            val parsed = if (status in 200..299) {
                                TriSessionLogic.parseLoginResponse(body)
                            } else {
                                null
                            }
                            if (parsed == null) {
                                "Refresh rejected (HTTP $status); log in again (fail-closed)."
                            } else {
                                val expiresAt = TriSessionLogic.expiresAtEpochMs(
                                    parsed, System.currentTimeMillis(),
                                )
                                SecureSessionStore(appContext).save(parsed.token, expiresAt)
                                appContext.getSharedPreferences("tri_session_meta", android.content.Context.MODE_PRIVATE)
                                    .edit().putLong("expires_at_epoch_ms", expiresAt).apply()
                                val auth = current.copy(
                                    bearerToken = parsed.token, expiresAtEpochMs = expiresAt,
                                )
                                mainHandler.post {
                                    sessionState.value = auth
                                    state = state.copy(
                                        session = auth,
                                        statusDetail = "Session refreshed (rotation applied).",
                                    )
                                }
                                "Session refreshed."
                            }
                        } catch (ex: Exception) {
                            "Refresh unreachable: ${ex.message ?: ex.javaClass.simpleName}"
                        }
                        mainHandler.post {
                            if (result.startsWith("Refresh rejected") ||
                                result.startsWith("Refresh unreachable")
                            ) {
                                state = state.copy(statusDetail = result)
                            }
                        }
                    }
                }) { Text(text = "Refresh session") }
                Button(onClick = {
                    // C-021 logout: revoke server-side, wipe encrypted session.
                    val current = activeSession
                    networkExecutor.execute {
                        runCatching {
                            TriApiClient(current.apiBaseUrl).logout(current.bearerToken)
                        }
                    }
                    SecureSessionStore(appContext).clear()
                    appContext.getSharedPreferences("tri_session_meta", android.content.Context.MODE_PRIVATE)
                        .edit().clear().apply()
                    sessionState.value = TriSessionState.Unauthenticated
                    state = state.copy(
                        session = TriSessionState.Unauthenticated,
                        statusDetail = "Logged out. Owner session required (fail-closed).",
                    )
                }) { Text(text = "Log out") }
            }

            if (activeSession == null) {
                TriLoginForm(
                    onLogin = { apiBaseUrl, workspaceId, email, password ->
                        state = state.copy(statusDetail = "Logging in (fail-closed)...")
                        networkExecutor.execute {
                            val result = try {
                                val client = TriApiClient(apiBaseUrl)
                                val (status, body) = client.login(email, password)
                                val parsed = if (status in 200..299) {
                                    TriSessionLogic.parseLoginResponse(body)
                                } else {
                                    null
                                }
                                if (parsed == null) {
                                    "Login rejected (HTTP $status). Owner session required (fail-closed)."
                                } else {
                                    val expiresAt = TriSessionLogic.expiresAtEpochMs(
                                        parsed, System.currentTimeMillis(),
                                    )
                                    SecureSessionStore(appContext).save(parsed.token, expiresAt)
                                    appContext.getSharedPreferences("tri_session_meta", android.content.Context.MODE_PRIVATE)
                                        .edit()
                                        .putString("workspace_id", workspaceId)
                                        .putString("workspace_name", workspaceId)
                                        .putString("api_base_url", apiBaseUrl)
                                        .putString("user_id", parsed.userId)
                                        .putLong("expires_at_epoch_ms", expiresAt)
                                        .apply()
                                    // C-015: register stored FCM token now that a
                                    // session exists (hash-only on the server).
                                    TriPushRegistrar.storedToken(appContext)?.let { fcm ->
                                        runCatching { client.registerPushToken(parsed.token, fcm) }
                                    }
                                    TriSyncScheduler.enqueue(appContext, apiBaseUrl)
                                    mainHandler.post {
                                        val auth = TriSessionState.Authenticated(
                                            userId = parsed.userId,
                                            activeWorkspaceId = workspaceId,
                                            activeWorkspaceName = workspaceId,
                                            bearerToken = parsed.token,
                                            apiBaseUrl = apiBaseUrl,
                                            expiresAtEpochMs = expiresAt,
                                        )
                                        sessionState.value = auth
                                        state = state.copy(
                                            session = auth,
                                            statusDetail = "Owner session active. Push registration attempted if FCM configured.",
                                        )
                                    }
                                    "Owner session active."
                                }
                            } catch (ex: Exception) {
                                "Login unreachable: ${ex.message ?: ex.javaClass.simpleName} (fail-closed)."
                            }
                            mainHandler.post {
                                if (state.session !is TriSessionState.Authenticated) {
                                    state = state.copy(statusDetail = result)
                                }
                            }
                        }
                    },
                )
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
                                    actionLabel.contains("Revenue", ignoreCase = true) ->
                                        client.fetchRevenueOverview(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                    actionLabel.contains("Quant", ignoreCase = true) ->
                                        client.fetchQuantStatus(currentSession.activeWorkspaceId, currentSession.bearerToken)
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

/** C-015 login form: persists encrypted session + meta so biometric unlock works. */
@Composable
fun TriLoginForm(onLogin: (String, String, String, String) -> Unit) {
    var apiBaseUrl by remember { mutableStateOf("https://trinityai.studio") }
    var workspaceId by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = apiBaseUrl, onValueChange = { apiBaseUrl = it },
            label = { Text("API base URL (https)") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = workspaceId, onValueChange = { workspaceId = it },
            label = { Text("Workspace ID") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = email, onValueChange = { email = it },
            label = { Text("Owner email") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = password, onValueChange = { password = it },
            label = { Text("Owner password") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = {
                onLogin(apiBaseUrl.trim(), workspaceId.trim(), email.trim(), password)
                password = ""
            },
            enabled = workspaceId.isNotBlank() && email.isNotBlank() && password.isNotBlank(),
        ) { Text(text = "Log in") }
    }
}
