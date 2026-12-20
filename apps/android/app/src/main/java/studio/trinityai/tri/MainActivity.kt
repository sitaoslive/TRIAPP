package studio.trinityai.tri

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import java.net.URL
import java.util.concurrent.Executors
import org.json.JSONObject
import studio.trinityai.tri.model.TriDestination
import studio.trinityai.tri.model.TriSessionState
import studio.trinityai.tri.model.TriUiState
import studio.trinityai.tri.network.TriApiClient
import studio.trinityai.tri.theme.TrinityTheme

class MainActivity : FragmentActivity() {
    private var state by mutableStateOf(TriUiState())
    private var busy by mutableStateOf(false)
    private val executor = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var generation = 0
    private var pendingSession: TriSessionState.Authenticated? = null
    private val expiry = Runnable { lock("Session expired. Authenticate again.") }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        setContent { TrinityTheme { TriShell(state, busy, ::verifyOwner, ::execute, ::refreshAdvisoryPlan, ::lock, ::selectDestination) } }
    }

    override fun onStop() {
        super.onStop()
        lock("Session locked when TRI left the foreground.")
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        executor.shutdownNow()
        super.onDestroy()
    }

    private fun lock(reason: String) {
        generation++
        pendingSession = null
        main.removeCallbacks(expiry)
        busy = false
        state = TriUiState(statusDetail = reason)
    }

    private fun selectDestination(dest: TriDestination) {
        state = state.copy(activeDestination = dest, statusDetail = "")
    }

    private fun verifyOwner(apiUrl: String, workspaceId: String, token: String) {
        if (busy) return
        val normalized = apiUrl.trim().trimEnd('/')
        val ok = runCatching {
            val url = URL(normalized)
            url.protocol == "https" && url.userInfo == null && url.query == null && url.ref == null
        }.getOrDefault(false)
        if (!ok || workspaceId.isBlank() || token.isBlank()) {
            state = state.copy(statusDetail = "Enter the HTTPS API URL, workspace ID, and short-lived owner access token.")
            return
        }
        val allowed = BiometricManager.Authenticators.BIOMETRIC_STRONG
        if (BiometricManager.from(this).canAuthenticate(allowed) != BiometricManager.BIOMETRIC_SUCCESS) {
            state = state.copy(statusDetail = "Enroll a strong fingerprint or other supported biometric in Android settings.")
            return
        }
        busy = true
        val attempt = ++generation
        executor.execute {
            val result = runCatching {
                val (status, json) = TriApiClient(normalized).verifyOwnerSession(workspaceId.trim(), token.trim())
                check(status == 200) { "Owner verification rejected (HTTP $status)" }
                val obj = JSONObject(json)
                val workspace = obj.getJSONObject("workspace")
                check(workspace.getString("id") == workspaceId.trim())
                TriSessionState.Authenticated(
                    userId = obj.getString("userId"),
                    activeWorkspaceId = workspace.getString("id"),
                    activeWorkspaceName = workspace.getString("name"),
                    bearerToken = token.trim(),
                    expiresAtEpochSeconds = obj.getLong("expiresAt"),
                    apiBaseUrl = normalized,
                )
            }
            main.post {
                if (generation != attempt || isFinishing || isDestroyed) return@post
                result.fold(onSuccess = { session ->
                    pendingSession = session
                    val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this),
                        object : BiometricPrompt.AuthenticationCallback() {
                            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                                if (generation != attempt) return
                                val verified = pendingSession ?: return
                                pendingSession = null
                                val remaining = verified.expiresAtEpochSeconds * 1000 - System.currentTimeMillis()
                                if (remaining <= 0) { lock("Access token expired."); return }
                                state = state.copy(session = verified, backendReachable = true, statusDetail = "Owner authenticated.")
                                busy = false
                                main.postDelayed(expiry, minOf(remaining, 15 * 60 * 1000L))
                            }
                            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                                if (generation == attempt) lock("Biometric authentication cancelled or unavailable.")
                            }
                        })
                    prompt.authenticate(BiometricPrompt.PromptInfo.Builder()
                        .setTitle("Unlock TRI")
                        .setSubtitle("Confirm your owner identity")
                        .setAllowedAuthenticators(allowed)
                        .setNegativeButtonText("Cancel")
                        .build())
                }, onFailure = {
                    busy = false
                    state = state.copy(statusDetail = "Owner authentication failed. Check the API, workspace and token.")
                })
            }
        }
    }

    private fun refreshAdvisoryPlan() {
        if (state.activeDestination == TriDestination.APEX && state.advisoryJobId != null) execute("", true)
    }

    private fun execute(command: String) = execute(command, false)

    private fun execute(command: String, refreshPlan: Boolean) {
        val session = state.session as? TriSessionState.Authenticated ?: return
        if (session.expiresAtEpochSeconds <= System.currentTimeMillis() / 1000) { lock("Session expired."); return }
        if (busy) return
        val at = generation
        val destination = state.activeDestination
        val planJobId = state.advisoryJobId
        busy = true
        state = state.copy(statusDetail = "Contacting backend…")
        executor.execute {
            val outcome = runCatching {
                val client = TriApiClient(session.apiBaseUrl)
                when (destination) {
                    TriDestination.HOME -> client.fetchApexBriefing(session.activeWorkspaceId, session.bearerToken)
                    TriDestination.APEX -> if (refreshPlan && planJobId != null)
                        client.fetchApexPlan(session.activeWorkspaceId, planJobId, session.bearerToken)
                    else client.sendApexCommand(session.activeWorkspaceId, command, session.bearerToken)
                    TriDestination.WORKSPACES -> client.fetchWorkspaces(session.bearerToken)
                    TriDestination.STUDIO -> client.fetchSkillFactoryDashboard(session.activeWorkspaceId, session.bearerToken)
                    TriDestination.CONTROL -> client.fetchIntegrityDashboard(session.activeWorkspaceId, session.bearerToken)
                }
            }
            main.post {
                if (generation != at) return@post
                busy = false
                outcome.fold(onSuccess = { (status, body) ->
                    if (status == 401 || status == 403) { lock("Session rejected by backend."); return@fold }
                    var nextJob = planJobId
                    val text = runCatching {
                        val parsed = JSONObject(body)
                        if (status == 200 && destination == TriDestination.APEX && refreshPlan) {
                            check(parsed.getString("jobId") == planJobId && parsed.getBoolean("advisoryOnly") &&
                                !parsed.getBoolean("externalActionsExecuted"))
                            if (parsed.getString("status") == "completed") {
                                check(parsed.getInt("actualCostCents") == 0 && parsed.getString("checksum").length == 64)
                                "Verified advisory plan (no external actions executed)\n" + parsed.getString("plan")
                            } else "Advisory plan: " + parsed.getString("status")
                        } else {
                            val result = parsed.optJSONObject("result")
                            if (status == 200 && destination == TriDestination.APEX) {
                                nextJob = if (result?.optString("intent") == "MISSION_PLANNING_QUEUED")
                                    result?.optJSONObject("data")?.optString("jobId")?.takeIf { it.isNotBlank() } else null
                            }
                            result?.optString("summary")?.takeIf { it.isNotBlank() } ?: parsed.toString(2)
                        }
                    }.getOrElse { "Backend response could not be verified." }
                    state = state.copy(backendReachable = true, advisoryJobId = nextJob, statusDetail = "HTTP $status\n$text")
                }, onFailure = { state = state.copy(backendReachable = false, statusDetail = "Backend unavailable. Try again.") })
            }
        }
    }
}

@Composable
private fun TriShell(
    state: TriUiState, busy: Boolean,
    onLogin: (String, String, String) -> Unit,
    onExecute: (String) -> Unit,
    onRefreshPlan: () -> Unit,
    onLock: (String) -> Unit,
    onSelect: (TriDestination) -> Unit,
) {
    val session = state.session as? TriSessionState.Authenticated
    var apiUrl by remember { mutableStateOf("https://trinityai.studio") }
    var workspaceId by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var command by remember { mutableStateOf("") }
    Scaffold(bottomBar = {
        if (session != null) NavigationBar {
            TriDestination.entries.forEach { dest ->
                NavigationBarItem(selected = state.activeDestination == dest, onClick = { onSelect(dest) },
                    icon = { Text(dest.label.take(1)) }, label = { Text(dest.label) })
            }
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(16.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("TRI — APEX OMNI", style = MaterialTheme.typography.headlineMedium)
            if (session == null) {
                Text("Owner sign-in")
                OutlinedTextField(apiUrl, { apiUrl = it }, Modifier.fillMaxWidth(), label = { Text("HTTPS API URL") }, singleLine = true)
                OutlinedTextField(workspaceId, { workspaceId = it }, Modifier.fillMaxWidth(), label = { Text("Workspace ID") }, singleLine = true)
                OutlinedTextField(token, { token = it }, Modifier.fillMaxWidth(), label = { Text("Owner access token") },
                    visualTransformation = PasswordVisualTransformation(), singleLine = true)
                Button(onClick = { val supplied = token; token = ""; onLogin(apiUrl, workspaceId, supplied) },
                    enabled = !busy && token.isNotBlank() && workspaceId.isNotBlank()) { Text("Verify and unlock") }
            } else {
                Text(session.activeWorkspaceName, style = MaterialTheme.typography.titleLarge)
                Button(onClick = { command = ""; onLock("Locked by owner.") }) { Text("Lock") }
                if (state.activeDestination == TriDestination.APEX) {
                    OutlinedTextField(command, { command = it }, Modifier.fillMaxWidth(),
                        label = { Text("Message APEX") }, minLines = 2)
                    Button(enabled = !busy && command.isNotBlank(), onClick = { val sent = command; command = ""; onExecute(sent) }) { Text("Send") }
                    if (state.advisoryJobId != null) Button(enabled = !busy, onClick = onRefreshPlan) { Text("Refresh advisory plan") }
                } else {
                    val label = when (state.activeDestination) {
                        TriDestination.HOME -> "Load briefing"
                        TriDestination.WORKSPACES -> "List workspaces"
                        TriDestination.STUDIO -> "Load skill factory"
                        TriDestination.CONTROL -> "Load integrity dashboard"
                        else -> "Refresh"
                    }
                    Button(enabled = !busy, onClick = { onExecute("") }) { Text(label) }
                }
            }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            Text(state.statusDetail)
        }
    }
}
