package studio.trinityai.tri.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import studio.trinityai.tri.model.TriDestination
import studio.trinityai.tri.model.TriUiState
import studio.trinityai.tri.theme.EditorialWhite
import studio.trinityai.tri.theme.TrinityBlack
import studio.trinityai.tri.theme.TrinityGraphite
import studio.trinityai.tri.theme.TrinityOrange
import studio.trinityai.tri.theme.TrinitySmoke

/**
 * Plain-language daily screens for Dani. One clear action per screen.
 * Nothing here invents numbers: money stays verified-only, anything not
 * proven says so, and every button either works or shows the exact error.
 */
@Composable
fun TriDestinationContent(
    state: TriUiState,
    enabled: Boolean = true,
    onRequestAction: (String) -> Unit,
) {
    val description = when (state.activeDestination) {
        TriDestination.HOME ->
            "Your day at a glance: what happened, what needs you, and the one next step."
        TriDestination.APEX ->
            "Ask me anything — type or speak. I prepare the work; you approve anything that spends, publishes, or contacts people."
        TriDestination.WORKSPACES ->
            "Your businesses, kept separate. Tap to see which ones you can open."
        TriDestination.STUDIO ->
            "Things waiting for your yes or no. Nothing goes out without your approval."
        TriDestination.CONTROL ->
            "Safety checks: spending caps, release gates, and whether systems are healthy."
        TriDestination.REVENUE ->
            "Real money only. Verified revenue stays USD 0 until a real sale settles — no forecasts dressed up as income."
        TriDestination.QUANT ->
            "Paper trading only. Live trading is off until you authorize and certify it. Simulated results are never revenue."
    }

    val primaryActionLabel = when (state.activeDestination) {
        TriDestination.HOME -> "Show my day"
        TriDestination.APEX -> "Send to Muse"
        TriDestination.WORKSPACES -> "Show my businesses"
        TriDestination.STUDIO -> "Show what needs my approval"
        TriDestination.CONTROL -> "Check safety"
        TriDestination.REVENUE -> "Show my money"
        TriDestination.QUANT -> "Show paper trading"
    }

    Surface(
        color = TrinityGraphite,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                text = state.activeDestination.label,
                color = TrinityOrange,
                style = MaterialTheme.typography.headlineSmall,
            )
            Text(
                text = description,
                color = EditorialWhite,
                style = MaterialTheme.typography.bodyLarge,
            )
            Text(
                text = state.statusDetail,
                color = TrinitySmoke,
                style = MaterialTheme.typography.bodyMedium,
            )
            Button(
                enabled = enabled,
                onClick = { onRequestAction(primaryActionLabel) },
                modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = TrinityOrange,
                    contentColor = TrinityBlack,
                ),
            ) {
                Text(text = primaryActionLabel, style = MaterialTheme.typography.titleMedium)
            }
            if (!enabled) {
                Text(
                    text = "Sign in first — then this button works.",
                    color = TrinitySmoke,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}
