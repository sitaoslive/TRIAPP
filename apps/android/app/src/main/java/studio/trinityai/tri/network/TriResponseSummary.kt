package studio.trinityai.tri.network

import org.json.JSONObject
import org.json.JSONArray
import studio.trinityai.tri.model.TriDestination

data class TriWorkspace(val id: String, val name: String)

object TriResponseSummary {
    fun ownerWorkspaces(body: String): List<TriWorkspace> {
        val array = JSONObject(body).getJSONArray("workspaces")
        return (0 until array.length()).mapNotNull { index ->
            val entry = array.optJSONObject(index) ?: return@mapNotNull null
            if (entry.optString("role") != "owner") return@mapNotNull null
            val workspace = entry.optJSONObject("workspace") ?: return@mapNotNull null
            val id = workspace.optString("id")
            val name = workspace.optString("name")
            if (id.isBlank() || name.isBlank()) null else TriWorkspace(id, name)
        }.distinctBy { it.id }
    }

    /** Explicit allowlist: no raw response, tokens, internal logs or arbitrary JSON. */
    fun render(destination: TriDestination, body: String): String? = runCatching {
        val root = JSONObject(body)
        when (destination) {
            TriDestination.HOME -> root.optJSONObject("briefing")?.let {
                listOfNotNull(it.string("executiveSummary"), it.string("narrative"),
                    it.string("generatedAt")?.let { time -> "Generated: $time" }).joinToString("\n").ifBlank { null }
            }
            TriDestination.APEX -> root.optJSONObject("result")?.let {
                listOfNotNull(it.string("summary"), it.string("status")?.let { status -> "Status: $status" })
                    .joinToString("\n").ifBlank { null }
            }
            TriDestination.WORKSPACES -> ownerWorkspaces(body).joinToString("\n") { it.name }.ifBlank { "No owner workspaces assigned." }
            TriDestination.STUDIO -> root.optJSONObject("dashboard")?.let { dash ->
                listOfNotNull(dash.count("skills"), dash.count("templates"), dash.count("pendingApprovals"))
                    .joinToString("\n").ifBlank { "Dashboard returned; no supported summary fields." }
            }
            TriDestination.CONTROL -> root.optJSONObject("dashboard")?.optJSONObject("releaseGate")?.let {
                if (it.has("approvedForProduction")) "Production approved: ${it.optBoolean("approvedForProduction")}" else null
            }
            TriDestination.REVENUE -> if (root.opt("verifiedRevenueCents") is Number)
                "Verified revenue: USD %.2f".format(java.util.Locale.US, root.getDouble("verifiedRevenueCents") / 100.0) else null
            TriDestination.QUANT -> listOfNotNull(root.string("mode")?.let { "Mode: $it" },
                root.string("status")?.let { "Status: $it" }).joinToString("\n").ifBlank { null }
        }?.take(4000)
    }.getOrNull()
    private fun JSONObject.string(key: String): String? = (opt(key) as? String)?.takeIf { it.isNotBlank() }
    private fun JSONObject.count(key: String): String? = when (val value = opt(key)) {
        is Number -> "$key: $value"
        is JSONArray -> "$key: ${value.length()}"
        else -> null
    }
}
