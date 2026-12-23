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
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import android.content.Intent
import android.speech.RecognizerIntent
import android.app.Activity
import androidx.compose.ui.platform.testTag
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
import androidx.compose.runtime.LaunchedEffect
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
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        handleWidgetAction(intent?.getStringExtra(TriWidgetAction.EXTRA_KEY))
        tryUnlockStoredSession()
        setContent {
            TrinityTheme {
                TriShell(sessionState, statusState, destinationState)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleWidgetAction(intent.getStringExtra(TriWidgetAction.EXTRA_KEY))
    }

    fun requestNotificationPermissionIfNeeded() {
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
                    if (token.isNullOrBlank() || workspaceId.isNullOrBlank() || apiBaseUrl.isNullOrBlank() || apiBaseUrl != BuildConfig.TRI_API_BASE_URL) {
                        statusState.value = "Stored session incomplete (fail-closed). Login required."
                    } else if (meta.getLong("expires_at_epoch_ms", 0L) <= System.currentTimeMillis() ||
                        SecureSessionStore(this).load() != token) {
                        statusState.value = "Session expired. Log in again."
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
                        // Offline mutation replay remains blocked pending backend idempotency.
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
    // A single navigation and session authority; widget intents update the same state.
    LaunchedEffect(sessionState.value, destinationState.value) {
        state = state.copy(session = sessionState.value, activeDestination = destinationState.value)
    }
    LaunchedEffect(statusState.value) { state = state.copy(statusDetail = statusState.value) }
    var busy by remember { mutableStateOf(false) }
    var responseText by remember { mutableStateOf("") }
    var command by remember { mutableStateOf("") }
    LaunchedEffect(destinationState.value, sessionState.value) { responseText = ""; command = "" }
    var workspaceChoices by remember { mutableStateOf<List<studio.trinityai.tri.network.TriWorkspace>>(emptyList()) }
    val voiceLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK && sessionState.value is TriSessionState.Authenticated) {
            command = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.take(2000).orEmpty()
        }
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
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 8.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                TriDestination.entries.forEach { dest ->
                    val isSelected = state.activeDestination == dest
                    Button(
                        modifier = Modifier.testTag("nav_${dest.name}").semantics { selected = state.activeDestination == dest },
                        onClick = { destinationState.value = dest; state = state.copy(activeDestination = dest); responseText = ""; command = "" },
                        enabled = !busy,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (isSelected) TrinityOrange else TrinityBlack,
                            contentColor = if (isSelected) TrinityBlack else TrinitySmoke,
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
                .verticalScroll(rememberScrollState())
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
                if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    Button(onClick = { (appContext as? MainActivity)?.requestNotificationPermissionIfNeeded() }) { Text("Enable notifications") }
                }
                if (activeSession.expiresAtEpochMs > 0) {
                    Text(
                        text = "Session expires at " +
                            java.text.SimpleDateFormat("HH:mm", java.util.Locale.US)
                                .format(java.util.Date(activeSession.expiresAtEpochMs)),
                        color = TrinitySmoke,
                    )
                }
                Button(enabled = !busy, onClick = {
                    busy = true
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
                            "Refresh unreachable: ${ex.javaClass.simpleName}"
                        }
                        mainHandler.post {
                            busy = false
                            if (result.startsWith("Refresh rejected") ||
                                result.startsWith("Refresh unreachable")
                            ) {
                                state = state.copy(statusDetail = result)
                            }
                        }
                    }
                }) { Text(text = "Refresh session") }
                Button(enabled = !busy, onClick = {
                    // C-021 logout: revoke server-side, wipe encrypted session.
                    val current = activeSession
                    networkExecutor.execute {
                        runCatching {
                            TriApiClient(current.apiBaseUrl).logout(current.bearerToken)
                        }
                    }
                    SecureSessionStore(appContext).clear()
                    TriSyncScheduler.cancel(appContext)
                    responseText = ""; command = ""; workspaceChoices = emptyList()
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
                    enabled = !busy,
                    onLogin = { apiBaseUrl, workspaceId, email, password ->
                        busy = true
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
                                    "Login rejected (HTTP $status): " + runCatching {
                                        org.json.JSONObject(body).getJSONObject("error")
                                            .let { it.optString("code") + " " + it.optString("message") }
                                    }.getOrDefault("unparseable server response") +
                                    ". Owner session required (fail-closed)."
                                } else {
                                    val choices = client.fetchOwnerWorkspaces(parsed.token)
                                    val selectedWorkspace = (if (workspaceId.isBlank()) choices.firstOrNull()
                                        else choices.firstOrNull { it.id == workspaceId })
                                        ?: error("No owner workspace assigned")
                                    val expiresAt = TriSessionLogic.expiresAtEpochMs(
                                        parsed, System.currentTimeMillis(),
                                    )
                                    SecureSessionStore(appContext).save(parsed.token, expiresAt)
                                    appContext.getSharedPreferences("tri_session_meta", android.content.Context.MODE_PRIVATE)
                                        .edit()
                                        .putString("workspace_id", selectedWorkspace.id)
                                        .putString("workspace_name", selectedWorkspace.name)
                                        .putString("api_base_url", apiBaseUrl)
                                        .putString("user_id", parsed.userId)
                                        .putLong("expires_at_epoch_ms", expiresAt)
                                        .apply()
                                    // C-015: register stored FCM token now that a
                                    // session exists (hash-only on the server).
                                    TriPushRegistrar.storedToken(appContext)?.let { fcm ->
                                        runCatching { client.registerPushToken(parsed.token, fcm) }
                                    }
                                    // Offline mutation replay remains blocked pending backend idempotency.
                                    mainHandler.post {
                                        val auth = TriSessionState.Authenticated(
                                            userId = parsed.userId,
                                            activeWorkspaceId = selectedWorkspace.id,
                                            activeWorkspaceName = selectedWorkspace.name,
                                            bearerToken = parsed.token,
                                            apiBaseUrl = apiBaseUrl,
                                            expiresAtEpochMs = expiresAt,
                                        )
                                        workspaceChoices = choices
                                        sessionState.value = auth
                                        state = state.copy(
                                            session = auth,
                                            statusDetail = "Owner session active. Push registration attempted if FCM configured.",
                                        )
                                    }
                                    "Owner session active."
                                }
                            } catch (ex: Exception) {
                                "Login unreachable: ${ex.javaClass.simpleName} (fail-closed)."
                            }
                            mainHandler.post {
                                busy = false
                                if (state.session !is TriSessionState.Authenticated) {
                                    state = state.copy(statusDetail = result)
                                }
                            }
                        }
                    },
                )
            }
            if (activeSession != null && workspaceChoices.size > 1) {
                Text("Choose workspace", color = TrinitySmoke)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    workspaceChoices.forEach { workspace ->
                        Button(enabled = !busy && workspace.id != activeSession.activeWorkspaceId, onClick = {
                            val updated = activeSession.copy(activeWorkspaceId = workspace.id, activeWorkspaceName = workspace.name)
                            appContext.getSharedPreferences("tri_session_meta", android.content.Context.MODE_PRIVATE).edit()
                                .putString("workspace_id", workspace.id).putString("workspace_name", workspace.name).apply()
                            sessionState.value = updated
                            state = state.copy(session = updated, backendReachable = false)
                            responseText = ""; command = ""
                        }) { Text(workspace.name) }
                    }
                }
            }
            if (activeSession != null && state.activeDestination == TriDestination.APEX) {
                OutlinedTextField(value = command, onValueChange = { command = it.take(2000) },
                    label = { Text("Ask APEX / Habla con APEX") }, modifier = Modifier.fillMaxWidth(), enabled = !busy)
                Button(enabled = !busy, onClick = {
                    try {
                        voiceLauncher.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-CO")
                            putExtra(RecognizerIntent.EXTRA_PROMPT, "Habla con APEX")
                        })
                    } catch (_: Exception) { state = state.copy(statusDetail = "Voice recognition unavailable. Type your command.") }
                }) { Text("Speak / Hablar") }
                Text("Review your transcript before sending. Commands may request actions.", color = TrinitySmoke)
            }
            TriDestinationContent(
                state = state,
                enabled = !busy && activeSession != null && (state.activeDestination != TriDestination.APEX || command.isNotBlank()),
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
                        busy = true
                        responseText = ""
                        state = state.copy(statusDetail = "Executing ($actionLabel) against backend...")
                        val requestedDestination = state.activeDestination
                        val requestedCommand = command.trim()
                        networkExecutor.execute {
                            val resultText = try {
                                val client = TriApiClient(currentSession.apiBaseUrl)
                                val (status, body) = when (requestedDestination) {
                                    TriDestination.HOME -> client.fetchApexBriefing(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.APEX -> client.sendApexCommand(currentSession.activeWorkspaceId, requestedCommand, currentSession.bearerToken)
                                    TriDestination.WORKSPACES -> {
                                        val reply = client.fetchWorkspaces(currentSession.bearerToken)
                                        if (reply.first in 200..299) {
                                            val found = studio.trinityai.tri.network.TriResponseSummary.ownerWorkspaces(reply.second)
                                            mainHandler.post { if (sessionState.value == currentSession) workspaceChoices = found }
                                        }
                                        reply
                                    }
                                    TriDestination.STUDIO -> client.fetchSkillFactoryDashboard(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.CONTROL -> client.fetchIntegrityDashboard(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.REVENUE -> client.fetchRevenueOverview(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.QUANT -> client.fetchQuantStatus(currentSession.activeWorkspaceId, currentSession.bearerToken)
                                }
                                if (status in 200..299) {
                                    val summary = studio.trinityai.tri.network.TriResponseSummary.render(requestedDestination, body)
                                    if (summary == null) "Response format not recognized; no outcome verified."
                                    else "Received (HTTP $status)\n$summary"
                                } else {
                                    "Rejected (HTTP $status) [$actionLabel]"
                                }
                            } catch (ex: Exception) {
                                "Backend unreachable [$actionLabel]: ${ex.javaClass.simpleName}"
                            }
                            mainHandler.post {
                                busy = false
                                if (sessionState.value == currentSession && destinationState.value == requestedDestination) {
                                    responseText = resultText.substringAfter("\n", "")
                                    state = state.copy(
                                        backendReachable = resultText.startsWith("Received"),
                                        statusDetail = resultText.substringBefore("\n"),
                                    )
                                }
                            }
                        }
                    }
                },
            )
            if (responseText.isNotBlank()) Text(responseText, color = EditorialWhite, modifier = Modifier.testTag("tri_response"))
        }
    }
}

/** C-015 login form: persists encrypted session + meta so biometric unlock works. */
@Composable
fun TriLoginForm(enabled: Boolean = true, onLogin: (String, String, String, String) -> Unit) {
    val apiBaseUrl = BuildConfig.TRI_API_BASE_URL
    var workspaceId by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = apiBaseUrl, onValueChange = {}, readOnly = true,
            label = { Text("API base URL (https)") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = workspaceId, onValueChange = { workspaceId = it },
            label = { Text("Workspace ID (optional)") }, singleLine = true,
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
            enabled = enabled && email.isNotBlank() && password.isNotBlank(),
        ) { Text(text = "Log in") }
    }
}
