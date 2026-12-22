package studio.trinityai.tri.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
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
 * Master Directive Part X (Sections 20–21):
 * Canonical TRI destinations (HOME, APEX, WORKSPACES, STUDIO, CONTROL,
 * plus Partition D REVENUE + QUANT)
 * with explicit fail-closed, empty, error, and offline states — zero fake metrics.
 */
@Composable
fun TriDestinationContent(
    state: TriUiState,
    enabled: Boolean = true,
    onRequestAction: (String) -> Unit,
) {
    val description = when (state.activeDestination) {
        TriDestination.HOME ->
            "Executive Command Center: live APEX Morning Briefing (ES/EN), verified revenue, pending approvals, and urgent LEX sanitized handoffs."
        TriDestination.APEX ->
            "APEX OMNI Bilingual Voice & Text Interface: speak or type naturally in Spanish or English. Fails closed when LLM provider is unconfigured."
        TriDestination.WORKSPACES ->
            "Isolated Portfolio: Personal HQ, Trinity Studio, TRINITY TO START, TRINITY ACTION LAB, PETWISE, Atomé Design, and isolated LEX Supreme Colombia."
        TriDestination.STUDIO ->
            "Trinity Cinema, Universal Skill Factory & SENTINEL Gate: Teach APEX, certified SKILL.md automations, OpenAI Images + Direct LTX Video (fal.ai forbidden), and approval queue."
        TriDestination.CONTROL ->
            "Control & Integrity Center: J01–J35 release gate, USD \$5/day prepaid Financial Governor, Skill Factory emergency pause, and integration health."
        TriDestination.REVENUE ->
            "Digital Revenue Engine: businesses, KDP studio (guided manual publishing), products, marketplace states, portfolio finance. Verified revenue stays USD 0 until real sales; publish/spend are approval-gated."
        TriDestination.QUANT ->
            "TRINITY QUANT — Dashboard, Strategy Lab, Market Intelligence, AI Quant Desk (APEX), Trading Control Center: paper mode by default, live disabled without owner authorization + certification + broker. Carm1ne6 upstream pinned/isolated (14 strategies, 10 bots, 10 desks, none live-certified), SENTINEL risk, brokers not_configured honestly, Qwen4 via OmniRoute free-first (not_configured until capability tests pass), owner kill switch. Simulated results are never revenue."
    }

    val primaryActionLabel = when (state.activeDestination) {
        TriDestination.HOME -> "Load Live APEX Briefing (ES)"
        TriDestination.APEX -> "Send APEX command"
        TriDestination.WORKSPACES -> "Load authorized workspaces"
        TriDestination.STUDIO -> "Inspect SENTINEL Creative Queue"
        TriDestination.CONTROL -> "Load Integrity Status"
        TriDestination.REVENUE -> "Load Revenue Overview"
        TriDestination.QUANT -> "Load Quant Status (Paper, Live Disabled)"
    }

    Surface(
        color = TrinityGraphite,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = state.activeDestination.label,
                color = TrinityOrange,
                style = MaterialTheme.typography.titleMedium,
            )
            Text(
                text = description,
                color = EditorialWhite,
                style = MaterialTheme.typography.bodyMedium,
            )
            Text(
                text = "Status: ${state.statusDetail}",
                color = TrinitySmoke,
                style = MaterialTheme.typography.bodySmall,
            )
            Button(
                enabled = enabled,
                onClick = { onRequestAction(primaryActionLabel) },
                colors = ButtonDefaults.buttonColors(
                    containerColor = TrinityOrange,
                    contentColor = TrinityBlack,
                ),
            ) {
                Text(text = primaryActionLabel)
            }
        }
    }
}
