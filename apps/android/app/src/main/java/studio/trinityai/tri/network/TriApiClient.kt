package studio.trinityai.tri.network

import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import org.json.JSONObject

/**
 * Master Directive Part X (Sections 19, 21, 28):
 * Native Android HTTP client for TRI -> TRINITY HQ Backend API.
 * Strictly owner-authenticated via ephemeral bearer token; never embeds provider or administrative database keys.
 */
class TriApiClient(private val baseUrl: String) {
    // C-018: bearer <redacted> only to https public hosts; no credentials in URL,
    // no loopback/private/link-local/metadata hosts.
    private val normalizedBase: String = validateBaseUrl(baseUrl)

    companion object {
        fun validateBaseUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            val url = try { URL(trimmed) } catch (e: Exception) {
                throw IllegalArgumentException("apiBaseUrl is not a valid URL")
            }
            require(url.protocol == "https") { "apiBaseUrl must use https (SSRF guard)" }
            require(url.path in listOf("", "/") && url.query == null && url.ref == null && url.port in listOf(-1, 443)) { "apiBaseUrl must be an HTTPS origin" }
            require(url.userInfo.isNullOrBlank()) { "apiBaseUrl must not embed credentials" }
            val host = url.host.lowercase()
            require(host.isNotBlank() && host.contains('.')) { "apiBaseUrl host must be a public FQDN" }
            require(host != "localhost" && !host.endsWith(".localhost") &&
                !host.endsWith(".local") && !host.endsWith(".internal")) {
                "apiBaseUrl host must not be internal (SSRF guard)"
            }
            val ipv4 = host.split('.').map { it.toIntOrNull() }
            if (ipv4.size == 4 && ipv4.all { it != null }) {
                val a = ipv4[0]!!; val b = ipv4[1]!!
                require(!(a == 0 || a == 10 || a == 127 || a >= 224 ||
                    (a == 172 && b in 16..31) || (a == 192 && b == 168) ||
                    (a == 169 && b == 254) || (a == 100 && b in 64..127))) {
                    "apiBaseUrl host must not be a private IP (SSRF guard)"
                }
            }
            require(!host.contains(':')) { "apiBaseUrl IPv6 literals are not allowed" }
            return trimmed
        }
    }

    fun fetchWorkspaces(bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/workspaces", bearerToken, null)

    fun fetchOwnerWorkspaces(bearerToken: String): List<TriWorkspace> {
        val (status, body) = fetchWorkspaces(bearerToken)
        check(status in 200..299) { "Workspace discovery rejected" }
        return TriResponseSummary.ownerWorkspaces(body)
    }

    fun checkLiveness(): Pair<Int, String> = request("GET", "/health/live", null, null)

    /** Owner login (A-003/C-010): env-configured server credential, no embedded secrets. */
    fun login(email: String, password: String): Pair<Int, String> =
        request("POST", "/v1/auth/login", null, json("email" to email, "password" to password))

    private fun enc(value: String): String = URLEncoder.encode(value, Charsets.UTF_8.name())

    private fun json(vararg pairs: Pair<String, Any?>): String {
        val obj = JSONObject()
        for ((k, v) in pairs) obj.put(k, v)
        return obj.toString()
    }

    /** C-021 refresh with rotation: old token is revoked server-side. */
    fun refreshSession(bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/auth/refresh", bearerToken, "{}")

    /** C-021 logout: revokes token + push tokens server-side. */
    fun logout(bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/auth/logout", bearerToken, "{}")

    /** C-021 visible session state (user + expiry). */
    fun fetchSession(bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/auth/session", bearerToken, null)

    /** C-015 register FCM token (server stores hash only; sending uncommissioned). */
    fun registerPushToken(bearerToken: String, fcmToken: String): Pair<Int, String> =
        request(
            "POST", "/v1/devices/push-token", bearerToken,
            json("platform" to "android", "token" to fcmToken),
        )

    fun revokePushToken(bearerToken: String, fcmToken: String): Pair<Int, String> =
        request(
            "DELETE", "/v1/devices/push-token", bearerToken,
            json("token" to fcmToken),
        )

    fun fetchApexBriefing(workspaceId: String, bearerToken: String, language: String = "es"): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/apex/briefing?workspaceId=${enc(workspaceId)}&type=morning&lang=${enc(language)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun sendApexCommand(
        workspaceId: String,
        command: String,
        bearerToken: String,
        idempotencyKey: String? = null,
    ): Pair<Int, String> {
        // C-015: key travels as a header because /v1/jarvis/command body
        // schema is strict; server-side dedupe on this header is a backend gap.
        return request(
            method = "POST",
            path = "/v1/jarvis/command",
            bearerToken = bearerToken,
            jsonBody = json("workspaceId" to workspaceId, "command" to command),
            extraHeaders = if (idempotencyKey.isNullOrBlank()) emptyMap()
                else mapOf("Idempotency-Key" to idempotencyKey),
        )
    }

    fun fetchIntegrityDashboard(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/integrity/dashboard?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchSkillFactoryDashboard(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/skill-factory/dashboard?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchAcquisitionDashboard(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/dashboard?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun emergencyPauseWorkspaceSkills(
        workspaceId: String,
        reason: String,
        bearerToken: String,
    ): Pair<Int, String> {
                return request(
            method = "POST",
            path = "/v1/skill-factory/emergency/pause",
            bearerToken = bearerToken,
            jsonBody = json("workspaceId" to workspaceId, "scope" to "workspace", "reason" to reason),
        )
    }

    fun fetchPlatformCapabilities(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/integrity/capabilities?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchScheduleCatalog(bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/schedules/catalog",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun explainKnowledge(workspaceId: String, query: String, bearerToken: String): Pair<Int, String> {
                return request(
            method = "POST",
            path = "/v1/memory/explain",
            bearerToken = bearerToken,
            jsonBody = json("workspaceId" to workspaceId, "query" to query),
        )
    }

    fun exportSkillPackage(workspaceId: String, skillKey: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/skill-factory/packages/export?workspaceId=${enc(workspaceId)}&skillKey=${enc(skillKey)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun analyzeSkillDependencies(workspaceId: String, capabilityId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/skill-factory/dependencies/impact?workspaceId=${enc(workspaceId)}&capabilityId=${enc(capabilityId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchAcquisitionProspects(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/prospects?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchProspectDetail(workspaceId: String, prospectId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/prospects/detail?workspaceId=${enc(workspaceId)}&prospectId=${enc(prospectId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchSevenDayPilotReport(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/pilot/report?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchUniversalInbox(workspaceId: String, unreadOnly: Boolean, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/inbox?workspaceId=${enc(workspaceId)}&unreadOnly=$unreadOnly",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchCustomer360(workspaceId: String, customerId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/customers/360?workspaceId=${enc(workspaceId)}&customerId=${enc(customerId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun globalSearch(workspaceId: String, query: String, bearerToken: String): Pair<Int, String> {
                return request(
            method = "POST",
            path = "/v1/search/global",
            bearerToken = bearerToken,
            jsonBody = json("workspaceId" to workspaceId, "query" to query),
        )
    }

    fun fetchWealthCenter(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/wealth/center?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun captureIdea(
        workspaceId: String,
        title: String,
        description: String,
        businessArea: String,
        bearerToken: String,
    ): Pair<Int, String> {
                                return request(
            method = "POST",
            path = "/v1/wealth/ideas",
            bearerToken = bearerToken,
            jsonBody = json("workspaceId" to workspaceId, "title" to title, "description" to description, "businessArea" to businessArea, "sourceChannel" to "tri_voice"),
        )
    }

    fun fetchCommercialReadiness(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/wealth/readiness?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchWeeklyExecutiveReview(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/wealth/weekly-review?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchExecutionTraces(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/observability/traces?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchOssEvaluations(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/platform/oss-evaluations?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchDisasterRecoveryStatus(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/observability/dr-status?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchTraceIntelligenceAnalysis(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/observability/traces/analyze?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchAgenticCommerceCatalog(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/agentic-commerce/catalog?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchCreativeTasteProfile(
        workspaceId: String,
        brandProfile: String,
        bearerToken: String,
    ): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/learning/creative-taste/profile?workspaceId=${enc(workspaceId)}&brandProfile=${enc(brandProfile)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun ingestSoftwareFactorySignal(
        workspaceId: String,
        source: String,
        affectedService: String,
        summary: String,
        severity: String,
        bearerToken: String,
    ): Pair<Int, String> {
                val body = json("workspaceId" to workspaceId, "source" to source, "affectedService" to affectedService, "summary" to summary, "severity" to severity)
        return request(
            method = "POST",
            path = "/v1/software-factory/signals",
            bearerToken = bearerToken,
            jsonBody = body,
        )
    }

    fun fetchCorrelatedIncidents(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/observability/incidents/correlate?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchSecurityPosture(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/sentinel/security-posture?workspaceId=${enc(workspaceId)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun ingestSecureDocument(
        workspaceId: String,
        filename: String,
        mimeType: String,
        contentText: String,
        confidential: Boolean,
        bearerToken: String,
    ): Pair<Int, String> {
                val body = json("workspaceId" to workspaceId, "filename" to filename, "mimeType" to mimeType, "contentText" to contentText, "confidential" to confidential)
        return request(
            method = "POST",
            path = "/v1/assets/documents/ingest",
            bearerToken = bearerToken,
            jsonBody = body,
        )
    }

    fun fetchShowroomCatalog(
        workspaceId: String,
        brandPreset: String,
        bearerToken: String,
    ): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/showroom/catalog?workspaceId=${enc(workspaceId)}&brandPreset=${enc(brandPreset)}",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun recommendShowroomLayout(
        workspaceId: String,
        brandPreset: String,
        roomCategory: String,
        style: String,
        conceptTier: String,
        budgetAmount: Int,
        strictBudget: Boolean,
        bearerToken: String,
    ): Pair<Int, String> {
        val body = json("workspaceId" to workspaceId, "brandPreset" to brandPreset, "roomCategory" to roomCategory, "style" to style, "conceptTier" to conceptTier, "budgetAmount" to budgetAmount, "strictBudget" to strictBudget)
        return request(
            method = "POST",
            path = "/v1/showroom/recommend",
            bearerToken = bearerToken,
            jsonBody = body,
        )
    }

    // Partition D: Digital Revenue Engine + TRINITY QUANT (same API as web).
    // Paper mode / USD 0 honesty is enforced server-side; kill/resume and
    // mode changes are owner-only and AI actors are rejected by the API.
    fun fetchRevenueOverview(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/revenue/overview?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchRevenueBusinesses(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/revenue/businesses?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchKdpProjects(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/revenue/kdp/projects?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchRevenueMarketplaces(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/revenue/marketplaces?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchQuantStatus(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/quant/status?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchQuantStrategies(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/quant/strategies?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchQuantBots(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/quant/bots?workspaceId=${enc(workspaceId)}", bearerToken, null)

    // Full-spec Quant workspace: Dashboard / Strategy Lab / Market
    // Intelligence / AI Quant Desk / Trading Control Center + Qwen4
    // control center. All real backend routes; honest not_configured
    // states, paper default, live disabled, no fabricated results.
    fun fetchQuantUpstream(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/quant/upstream?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchQuantBrokers(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/quant/brokers?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchQuantDesk(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/quant/desk?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchQuantDivision(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/quant/division?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchQwen4Status(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/model-gateway/qwen4?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun mapQuantCommand(workspaceId: String, command: String, bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/quant/command/map", bearerToken,
            json("workspaceId" to workspaceId, "command" to command))

    // Growth & Operations: Executive/Marketing Studio/Sales Command/AI
    // Workforce/Knowledge/Security/Approval centers (real backend only;
    // supervised, outbound/publication/spend disabled).
    fun fetchGrowthStatus(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/growth/status?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchGrowthUpstreams(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/growth/upstreams?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchGrowthPilots(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/growth/pilots?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun mapGrowthCommand(workspaceId: String, command: String, bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/growth/command/map", bearerToken,
            json("workspaceId" to workspaceId, "command" to command))

    // TRINITY VENTURES workspace: Opportunity Radar/Business Analyzer/
    // Venture Factory/SEO/Acquisition/Revenue centers (real backend only;
    // outbound/publication/spend disabled, production NO-GO).
    fun fetchVenturesStatus(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/ventures/status?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchVenturesUpstreams(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/ventures/upstreams?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchVenturesServices(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/ventures/services?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun fetchVenturesPilots(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/ventures/pilots?workspaceId=${enc(workspaceId)}", bearerToken, null)

    fun mapVenturesCommand(workspaceId: String, command: String, bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/ventures/command/map", bearerToken,
            json("workspaceId" to workspaceId, "command" to command))

    fun quantEmergencyPause(workspaceId: String, reason: String, bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/quant/emergency/pause", bearerToken,
            json("workspaceId" to workspaceId, "reason" to reason))

    fun quantEmergencyKill(workspaceId: String, reason: String, bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/quant/emergency/kill", bearerToken,
            json("workspaceId" to workspaceId, "reason" to reason))

    fun quantEmergencyResume(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("POST", "/v1/quant/emergency/resume", bearerToken,
            json("workspaceId" to workspaceId))

    fun sendRevenueQuantCommand(
        workspaceId: String, command: String, bearerToken: String,
    ): Pair<Int, String> =
        request("POST", "/v1/revenue-quant/command", bearerToken,
            json("workspaceId" to workspaceId, "command" to command))

    private fun request(
        method: String,
        path: String,
        bearerToken: String?,
        jsonBody: String?,
        extraHeaders: Map<String, String> = emptyMap(),
    ): Pair<Int, String> {
        val connection = (URL("$normalizedBase$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            instanceFollowRedirects = false // C-018: never follow to another origin with Authorization
            connectTimeout = 10_000
            readTimeout = 15_000
            setRequestProperty("Accept", "application/json")
            extraHeaders.forEach { (name, value) -> setRequestProperty(name, value) }
            if (!bearerToken.isNullOrBlank()) {
                setRequestProperty("Authorization", "Bearer $bearerToken")
            }
            if (jsonBody != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
            }
        }
        try {
        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
        return status to body
        } finally { connection.disconnect() }
    }
}
