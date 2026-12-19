package studio.trinityai.tri

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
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
import androidx.compose.runtime.getValue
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
import studio.trinityai.tri.ui.TriDestinationContent

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            TrinityTheme {
                TriShell()
            }
        }
    }
}

@Composable
fun TriShell() {
    var state by remember { mutableStateOf(TriUiState()) }
    val networkExecutor = remember { Executors.newSingleThreadExecutor() }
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

            TriDestinationContent(
                state = state,
                onRequestAction = { actionLabel ->
                    val currentSession = state.session
                    if (currentSession !is TriSessionState.Authenticated) {
                        state = state.copy(
                            statusDetail = "Blocked ($actionLabel): Owner biometric authentication required.",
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
                                        client.sendJarvisCommand(currentSession.activeWorkspaceId, actionLabel, currentSession.bearerToken)
                                }
                                if (status in 200..299) {
                                    "Verified (HTTP $status) [$actionLabel]: ${body.take(140)}"
                                } else {
                                    "Rejected (HTTP $status) [$actionLabel]: ${body.take(140)}"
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
