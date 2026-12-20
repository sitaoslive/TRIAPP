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
    private val normalizedBase = baseUrl.trimEnd('/')
    init {
        val url = URL(normalizedBase)
        require(url.protocol == "https" && url.userInfo == null && url.query == null && url.ref == null) {
            "An HTTPS backend origin is required"
        }
    }

    fun checkLiveness(): Pair<Int, String> = request("GET", "/health/live", null, null)

    fun fetchApexBriefing(workspaceId: String, bearerToken: String, language: String = "es"): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/apex/briefing?workspaceId=$workspaceId&type=morning&lang=$language",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun sendApexCommand(workspaceId: String, command: String, bearerToken: String): Pair<Int, String> {
        return request(
            method = "POST",
            path = "/v1/jarvis/command",
            bearerToken = bearerToken,
            jsonBody = JSONObject().put("workspaceId", workspaceId).put("command", command).toString(),
        )
    }

    fun fetchApexPlan(workspaceId: String, jobId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/apex/plans?workspaceId=" + URLEncoder.encode(workspaceId, "UTF-8") +
            "&jobId=" + URLEncoder.encode(jobId, "UTF-8"), bearerToken, null)

    fun verifyOwnerSession(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/auth/owner-session?workspaceId=" + URLEncoder.encode(workspaceId, "UTF-8"), bearerToken, null)

    fun fetchWorkspaces(bearerToken: String): Pair<Int, String> =
        request("GET", "/v1/workspaces", bearerToken, null)

    fun fetchIntegrityDashboard(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/integrity/dashboard?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchSkillFactoryDashboard(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/skill-factory/dashboard?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchAcquisitionDashboard(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/dashboard?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun emergencyPauseWorkspaceSkills(
        workspaceId: String,
        reason: String,
        bearerToken: String,
    ): Pair<Int, String> {
        val escapedReason = reason.replace("\\", "\\\\").replace("\"", "\\\"")
        return request(
            method = "POST",
            path = "/v1/skill-factory/emergency/pause",
            bearerToken = bearerToken,
            jsonBody = """{"workspaceId":"$workspaceId","scope":"workspace","reason":"$escapedReason"}""",
        )
    }

    fun fetchPlatformCapabilities(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/integrity/capabilities?workspaceId=$workspaceId",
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
        val escapedQuery = query.replace("\\", "\\\\").replace("\"", "\\\"")
        return request(
            method = "POST",
            path = "/v1/memory/explain",
            bearerToken = bearerToken,
            jsonBody = """{"workspaceId":"$workspaceId","query":"$escapedQuery"}""",
        )
    }

    fun exportSkillPackage(workspaceId: String, skillKey: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/skill-factory/packages/export?workspaceId=$workspaceId&skillKey=$skillKey",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun analyzeSkillDependencies(workspaceId: String, capabilityId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/skill-factory/dependencies/impact?workspaceId=$workspaceId&capabilityId=$capabilityId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchAcquisitionProspects(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/prospects?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchProspectDetail(workspaceId: String, prospectId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/prospects/detail?workspaceId=$workspaceId&prospectId=$prospectId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchSevenDayPilotReport(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/acquisition/pilot/report?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchUniversalInbox(workspaceId: String, unreadOnly: Boolean, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/inbox?workspaceId=$workspaceId&unreadOnly=$unreadOnly",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchCustomer360(workspaceId: String, customerId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/customers/360?workspaceId=$workspaceId&customerId=$customerId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun globalSearch(workspaceId: String, query: String, bearerToken: String): Pair<Int, String> {
        val escaped = query.replace("\\", "\\\\").replace("\"", "\\\"")
        return request(
            method = "POST",
            path = "/v1/search/global",
            bearerToken = bearerToken,
            jsonBody = """{"workspaceId":"$workspaceId","query":"$escaped"}""",
        )
    }

    fun fetchWealthCenter(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/wealth/center?workspaceId=$workspaceId",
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
        val t = title.replace("\\", "\\\\").replace("\"", "\\\"")
        val d = description.replace("\\", "\\\\").replace("\"", "\\\"")
        val a = businessArea.replace("\\", "\\\\").replace("\"", "\\\"")
        return request(
            method = "POST",
            path = "/v1/wealth/ideas",
            bearerToken = bearerToken,
            jsonBody = """{"workspaceId":"$workspaceId","title":"$t","description":"$d","businessArea":"$a","sourceChannel":"tri_voice"}""",
        )
    }

    fun fetchCommercialReadiness(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/wealth/readiness?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchWeeklyExecutiveReview(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/wealth/weekly-review?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchExecutionTraces(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/observability/traces?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchOssEvaluations(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/platform/oss-evaluations?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchDisasterRecoveryStatus(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/observability/dr-status?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchTraceIntelligenceAnalysis(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/observability/traces/analyze?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchAgenticCommerceCatalog(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/agentic-commerce/catalog?workspaceId=$workspaceId",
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
            path = "/v1/learning/creative-taste/profile?workspaceId=$workspaceId&brandProfile=$brandProfile",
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
        val safeSummary = summary.replace("\\", "\\\\").replace("\"", "\\\"")
        val body = """{"workspaceId":"$workspaceId","source":"$source","affectedService":"$affectedService","summary":"$safeSummary","severity":"$severity"}"""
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
            path = "/v1/observability/incidents/correlate?workspaceId=$workspaceId",
            bearerToken = bearerToken,
            jsonBody = null,
        )

    fun fetchSecurityPosture(workspaceId: String, bearerToken: String): Pair<Int, String> =
        request(
            method = "GET",
            path = "/v1/sentinel/security-posture?workspaceId=$workspaceId",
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
        val safeText = contentText.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n")
        val body = """{"workspaceId":"$workspaceId","filename":"$filename","mimeType":"$mimeType","contentText":"$safeText","confidential":$confidential}"""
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
            path = "/v1/showroom/catalog?workspaceId=$workspaceId&brandPreset=$brandPreset",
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
        val body = """{"workspaceId":"$workspaceId","brandPreset":"$brandPreset","roomCategory":"$roomCategory","style":"$style","conceptTier":"$conceptTier","budgetAmount":$budgetAmount,"strictBudget":$strictBudget}"""
        return request(
            method = "POST",
            path = "/v1/showroom/recommend",
            bearerToken = bearerToken,
            jsonBody = body,
        )
    }

    private fun request(
        method: String,
        path: String,
        bearerToken: String?,
        jsonBody: String?,
    ): Pair<Int, String> {
        val connection = (URL("$normalizedBase$path").openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            requestMethod = method
            connectTimeout = 10_000
            readTimeout = 15_000
            setRequestProperty("Accept", "application/json")
            if (!bearerToken.isNullOrBlank()) {
                setRequestProperty("Authorization", "Bearer $bearerToken")
            }
            if (jsonBody != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
            }
        }
        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
        connection.disconnect()
        return status to body
    }
}
