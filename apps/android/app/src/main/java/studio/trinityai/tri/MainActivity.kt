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
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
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
import kotlinx.coroutines.delay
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
    private val statusState = mutableStateOf("Sign in to continue.")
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
            TriWidgetAction.BRIEFING -> "Briefing requested — sign in first."
            TriWidgetAction.APPROVALS -> "Approvals requested — sign in first."
            TriWidgetAction.EMERGENCY_PAUSE ->
                "Emergency pause requested — confirm inside TRI after sign-in. Nothing executed yet."
        }
    }

    private fun tryUnlockStoredSession() {
        val token = SecureSessionStore(this).load()
        val gate = BiometricGate(this)
        when (BiometricPolicy.decide(token != null, gate.availability())) {
            BiometricDecision.NO_STORED_SESSION -> {
                val push = TriPushRegistrar.availability(this)
                statusState.value = if (push == PushAvailability.UNAVAILABLE_NO_GOOGLE_SERVICES) {
                    "Sign in to continue. (Push notifications are not set up yet.)"
                } else {
                    "Sign in to continue."
                }
            }
            BiometricDecision.FAIL_CLOSED_UNAVAILABLE ->
                statusState.value = "Your saved sign-in is locked: fingerprint or device PIN is unavailable. Sign in with your password."
            BiometricDecision.PROMPT -> gate.authenticate(
                onSuccess = {
                    val meta = getSharedPreferences("tri_session_meta", MODE_PRIVATE)
                    val workspaceId = meta.getString("workspace_id", null)
                    val workspaceName = meta.getString("workspace_name", null)
                    val apiBaseUrl = meta.getString("api_base_url", null)
                    if (token.isNullOrBlank() || workspaceId.isNullOrBlank() || apiBaseUrl.isNullOrBlank() || apiBaseUrl != BuildConfig.TRI_API_BASE_URL) {
                        statusState.value = "Saved sign-in incomplete. Please sign in again."
                    } else if (meta.getLong("expires_at_epoch_ms", 0L) <= System.currentTimeMillis() ||
                        SecureSessionStore(this).load() != token) {
                        statusState.value = "Session ended. Sign in again — it now lasts 8 hours and refreshes itself."
                    } else {
                        sessionState.value = TriSessionState.Authenticated(
                            userId = meta.getString("user_id", "owner") ?: "owner",
                            activeWorkspaceId = workspaceId,
                            activeWorkspaceName = workspaceName ?: workspaceId,
                            bearerToken = token,
                            apiBaseUrl = apiBaseUrl,
                            expiresAtEpochMs = meta.getLong("expires_at_epoch_ms", 0L),
                        )
                        statusState.value = "Welcome back, Dani."
                        // Offline mutation replay remains blocked pending backend idempotency.
                    }
                },
                onError = { message ->
                    statusState.value = "Unlock failed: $message"
                },
            )
        }
    }
}


/** Exact server error for the owner: code + message, never silent, never raw body. */
fun serverError(body: String): String = runCatching {
    val error = org.json.JSONObject(body).getJSONObject("error")
    listOf(error.optString("code"), error.optString("message"))
        .filter { it.isNotBlank() }.joinToString(" — ")
        .ifBlank { "server gave no reason" }
}.getOrDefault("server reply could not be read")

/** Refresh when under 2 minutes remain (or already expired). */
fun sessionNeedsRefresh(expiresAtEpochMs: Long, nowEpochMs: Long = System.currentTimeMillis()): Boolean =
    expiresAtEpochMs in 1..(nowEpochMs + 120_000)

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


    // Auto-refresh: renew 2 minutes before expiry so Dani is never kicked
    // out mid-action. Failure is shown exactly; session stays until expiry.
    val autoSession = sessionState.value as? TriSessionState.Authenticated
    LaunchedEffect(autoSession?.expiresAtEpochMs, autoSession?.bearerToken) {
        val current = autoSession ?: return@LaunchedEffect
        if (current.expiresAtEpochMs <= 0) return@LaunchedEffect
        val waitMs = current.expiresAtEpochMs - 120_000 - System.currentTimeMillis()
        if (waitMs > 0) delay(waitMs)
        if (sessionState.value != current) return@LaunchedEffect
        networkExecutor.execute {
            val message = try {
                val (status, body) = TriApiClient(current.apiBaseUrl).refreshSession(current.bearerToken)
                val parsed = if (status in 200..299) TriSessionLogic.parseLoginResponse(body) else null
                if (parsed == null) {
                    "Auto-refresh failed (HTTP $status): " + serverError(body)
                } else {
                    val expiresAt = TriSessionLogic.expiresAtEpochMs(parsed, System.currentTimeMillis())
                    SecureSessionStore(appContext).save(parsed.token, expiresAt)
                    appContext.getSharedPreferences("tri_session_meta", android.content.Context.MODE_PRIVATE)
                        .edit().putLong("expires_at_epoch_ms", expiresAt).apply()
                    val auth = current.copy(bearerToken = parsed.token, expiresAtEpochMs = expiresAt)
                    mainHandler.post {
                        if (sessionState.value == current) {
                            sessionState.value = auth
                            state = state.copy(session = auth, statusDetail = "Session refreshed automatically — good for another 8 hours.")
                        }
                    }
                    null
                }
            } catch (ex: Exception) {
                "Auto-refresh failed: ${ex.javaClass.simpleName} ${ex.message ?: ""}".trim()
            }
            if (message != null) mainHandler.post {
                if (sessionState.value == current) state = state.copy(statusDetail = message)
            }
        }
    }

    Scaffold(
        containerColor = TrinityBlack,
        bottomBar = {
            // Samsung-safe: sit above the system navigation bar/gesture area,
            // four big thumb targets, always fully visible (no side scroll).
            val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(TrinityGraphite)
                    .padding(start = 8.dp, end = 8.dp, top = 10.dp, bottom = 10.dp + navBottom),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(
                    TriDestination.HOME,
                    TriDestination.REVENUE,
                    TriDestination.STUDIO,
                    TriDestination.APEX,
                ).forEach { dest ->
                    val isSelected = state.activeDestination == dest
                    Button(
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 64.dp)
                            .testTag("nav_${dest.name}")
                            .semantics { selected = state.activeDestination == dest },
                        onClick = { destinationState.value = dest; state = state.copy(activeDestination = dest); responseText = ""; command = "" },
                        enabled = !busy,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (isSelected) TrinityOrange else TrinityBlack,
                            contentColor = if (isSelected) TrinityBlack else TrinitySmoke,
                        ),
                    ) {
                        Text(text = dest.label, style = MaterialTheme.typography.labelLarge)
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
                text = "TRI",
                color = EditorialWhite,
                style = MaterialTheme.typography.headlineMedium,
            )
            val contextLabel = when (val s = state.session) {
                is TriSessionState.Unauthenticated -> "Hi Dani — sign in and I will show your day."
                is TriSessionState.Authenticated -> "Hi Dani — ${s.activeWorkspaceName}"
            }
            Text(text = contextLabel, color = TrinitySmoke)
            val activeSession = state.session as? TriSessionState.Authenticated
            if (activeSession != null) {
                if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    Button(onClick = { (appContext as? MainActivity)?.requestNotificationPermissionIfNeeded() }) { Text("Enable notifications") }
                }
                if (activeSession.expiresAtEpochMs > 0) {
                    Text(
                        text = "Signed in until " +
                            java.text.SimpleDateFormat("HH:mm", java.util.Locale.US)
                                .format(java.util.Date(activeSession.expiresAtEpochMs)) +
                            " — refreshes automatically.",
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
                                "Could not refresh (HTTP $status): " + serverError(body) + ". Sign in again."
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
                                        statusDetail = "Session refreshed — good for another 8 hours.",
                                    )
                                }
                                "Session refreshed."
                            }
                        } catch (ex: Exception) {
                            "Refresh failed: ${ex.javaClass.simpleName} ${ex.message ?: ""}".trim()
                        }
                        mainHandler.post {
                            busy = false
                            if (result.startsWith("Could not refresh") ||
                                result.startsWith("Refresh failed")
                            ) {
                                state = state.copy(statusDetail = result)
                            }
                        }
                    }
                }) { Text(text = "Stay signed in") }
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
                        statusDetail = "Signed out. Sign in to continue.",
                    )
                }) { Text(text = "Log out") }
            }

            if (activeSession == null) {
                TriLoginForm(
                    enabled = !busy,
                    onLogin = { apiBaseUrl, workspaceId, email, password ->
                        busy = true
                        state = state.copy(statusDetail = "Signing in...")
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
                                    "Sign-in rejected (HTTP $status): " + serverError(body)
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
                                            statusDetail = "Signed in. Welcome, Dani.",
                                        )
                                    }
                                    "Signed in."
                                }
                            } catch (ex: Exception) {
                                "Sign-in failed: ${ex.javaClass.simpleName} ${ex.message ?: ""}".trim()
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
                Text("Choose business", color = TrinitySmoke)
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
                    label = { Text("Ask Muse anything") }, modifier = Modifier.fillMaxWidth(), enabled = !busy)
                Button(enabled = !busy, onClick = {
                    try {
                        voiceLauncher.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-CO")
                            putExtra(RecognizerIntent.EXTRA_PROMPT, "Talk to Muse")
                        })
                    } catch (_: Exception) { state = state.copy(statusDetail = "Voice is unavailable right now. Type instead — exact error shown, nothing sent.") }
                }) { Text("Speak") }
                Text("Check the text, then tap Send to Muse. Nothing spends or publishes without your approval.", color = TrinitySmoke)
            }

            if (activeSession != null && state.activeDestination == TriDestination.HOME) {
                // One next action + honest state. Every row is tappable.
                Text("Your one next step", color = TrinityOrange, style = MaterialTheme.typography.titleLarge)
                Button(
                    enabled = !busy,
                    onClick = {
                        destinationState.value = TriDestination.STUDIO
                        state = state.copy(activeDestination = TriDestination.STUDIO)
                        responseText = ""; command = ""
                    },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = TrinityOrange, contentColor = TrinityBlack),
                ) { Text("Check approvals waiting for you", style = MaterialTheme.typography.titleMedium) }
                listOf(
                    Triple("Verified", "Revenue USD 0 until a real sale settles.", TriDestination.REVENUE),
                    Triple("Partial", "Sign-in works on staging; this phone still has to prove it.", TriDestination.CONTROL),
                    Triple("Blocked", "Publishing waits for your exact-batch approval. Tap needed.", TriDestination.STUDIO),
                ).forEach { (label, detail, dest) ->
                    Button(
                        enabled = !busy,
                        onClick = {
                            destinationState.value = dest
                            state = state.copy(activeDestination = dest)
                            responseText = ""; command = ""
                        },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = TrinityGraphite, contentColor = EditorialWhite),
                    ) { Text("$label — $detail") }
                }
                Text("More", color = TrinitySmoke, style = MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(TriDestination.WORKSPACES, TriDestination.CONTROL, TriDestination.QUANT).forEach { dest ->
                        Button(
                            enabled = !busy,
                            onClick = {
                                destinationState.value = dest
                                state = state.copy(activeDestination = dest)
                                responseText = ""; command = ""
                            },
                            modifier = Modifier.weight(1f).heightIn(min = 56.dp)
                                .testTag("nav_${dest.name}")
                                .semantics { selected = state.activeDestination == dest },
                            colors = ButtonDefaults.buttonColors(containerColor = TrinityBlack, contentColor = TrinitySmoke),
                        ) { Text(dest.label) }
                    }
                }
            }
            TriDestinationContent(
                state = state,
                enabled = !busy && activeSession != null && (state.activeDestination != TriDestination.APEX || command.isNotBlank()),
                onRequestAction = { actionLabel ->
                    val currentSession = state.session
                    if (currentSession !is TriSessionState.Authenticated) {
                        state = state.copy(
                            statusDetail = "Sign in first — then \"$actionLabel\" works.",
                        )
                    } else if (currentSession.bearerToken.isBlank()) {
                        state = state.copy(
                            statusDetail = "Sign-in token missing. Sign out and sign in again.",
                        )
                    } else {
                        busy = true
                        responseText = ""
                        state = state.copy(statusDetail = "Working on it...")
                        val requestedDestination = state.activeDestination
                        val requestedCommand = command.trim()
                        networkExecutor.execute {
                            var effectiveSession = currentSession
                            val resultText = try {
                                // Refresh before the action if expiry is near,
                                // so a tap never dies on an expired session.
                                if (sessionNeedsRefresh(currentSession.expiresAtEpochMs)) {
                                    val boot = TriApiClient(currentSession.apiBaseUrl)
                                    val (rStatus, rBody) = boot.refreshSession(currentSession.bearerToken)
                                    val parsed = if (rStatus in 200..299) {
                                        TriSessionLogic.parseLoginResponse(rBody)
                                    } else {
                                        null
                                    }
                                    if (parsed == null) {
                                        throw IllegalStateException(
                                            "Session could not refresh (HTTP $rStatus): " + serverError(rBody) +
                                                ". Sign in again.",
                                        )
                                    }
                                    val expiresAt = TriSessionLogic.expiresAtEpochMs(
                                        parsed, System.currentTimeMillis(),
                                    )
                                    SecureSessionStore(appContext).save(parsed.token, expiresAt)
                                    appContext.getSharedPreferences(
                                        "tri_session_meta", android.content.Context.MODE_PRIVATE,
                                    ).edit().putLong("expires_at_epoch_ms", expiresAt).apply()
                                    effectiveSession = currentSession.copy(
                                        bearerToken = parsed.token, expiresAtEpochMs = expiresAt,
                                    )
                                    val renewed = effectiveSession
                                    mainHandler.post {
                                        if (sessionState.value == currentSession) {
                                            sessionState.value = renewed
                                            state = state.copy(session = renewed)
                                        }
                                    }
                                }
                                val client = TriApiClient(effectiveSession.apiBaseUrl)
                                val (status, body) = when (requestedDestination) {
                                    TriDestination.HOME -> client.fetchApexBriefing(effectiveSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.APEX -> client.sendApexCommand(effectiveSession.activeWorkspaceId, requestedCommand, effectiveSession.bearerToken)
                                    TriDestination.WORKSPACES -> {
                                        val reply = client.fetchWorkspaces(effectiveSession.bearerToken)
                                        if (reply.first in 200..299) {
                                            val found = studio.trinityai.tri.network.TriResponseSummary.ownerWorkspaces(reply.second)
                                            mainHandler.post { workspaceChoices = found }
                                        }
                                        reply
                                    }
                                    TriDestination.STUDIO -> client.fetchSkillFactoryDashboard(effectiveSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.CONTROL -> client.fetchIntegrityDashboard(effectiveSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.REVENUE -> client.fetchRevenueOverview(effectiveSession.activeWorkspaceId, currentSession.bearerToken)
                                    TriDestination.QUANT -> client.fetchQuantStatus(effectiveSession.activeWorkspaceId, currentSession.bearerToken)
                                }
                                if (status in 200..299) {
                                    val summary = studio.trinityai.tri.network.TriResponseSummary.render(requestedDestination, body)
                                    if (summary == null) "Server replied in a format I do not recognize — nothing is verified. Tell Muse the exact screen."
                                    else "Done\n$summary"
                                } else {
                                    "Server said no (HTTP $status): " + serverError(body)
                                }
                            } catch (ex: Exception) {
                                "Could not reach the server: ${ex.javaClass.simpleName} ${ex.message ?: ""}".trim()
                            }
                            mainHandler.post {
                                busy = false
                                if (destinationState.value == requestedDestination) {
                                    responseText = resultText.substringAfter("\n", "")
                                    state = state.copy(
                                        backendReachable = resultText.startsWith("Done"),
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
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            "Sign in once — you stay signed in for 8 hours and it refreshes itself.",
            color = TrinitySmoke,
        )
        OutlinedTextField(
            value = email, onValueChange = { email = it },
            label = { Text("Email") }, singleLine = true,
            modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp),
        )
        OutlinedTextField(
            value = password, onValueChange = { password = it },
            label = { Text("Password") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp),
        )
        Button(
            onClick = {
                onLogin(apiBaseUrl.trim(), "", email.trim(), password)
                password = ""
            },
            enabled = enabled && email.isNotBlank() && password.isNotBlank(),
            modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp),
            colors = ButtonDefaults.buttonColors(containerColor = TrinityOrange, contentColor = TrinityBlack),
        ) { Text(text = "Sign in", style = MaterialTheme.typography.titleMedium) }
        if (email.isBlank() || password.isBlank()) {
            Text("Type your email and password — then Sign in lights up.", color = TrinitySmoke)
        }
    }
}
