package studio.trinityai.tri.security

/**
 * C-015/C-021 pure session logic (JVM-testable, no Android deps):
 * login-response parsing, expiry math, refresh decision. Parsing is
 * deliberately strict — a malformed login body never creates a session.
 */
data class TriLoginResult(val token: String, val userId: String, val expiresInSeconds: Long)

object TriSessionLogic {
    /** Parse {"token":"...","userId":"...","expiresInSeconds":900} or null. */
    fun parseLoginResponse(body: String): TriLoginResult? {
        val token = extractString(body, "token") ?: return null
        val userId = extractString(body, "userId") ?: return null
        val expires = extractLong(body, "expiresInSeconds") ?: return null
        if (token.isBlank() || userId.isBlank() || expires !in 1..86_400) return null
        return TriLoginResult(token, userId, expires)
    }

    fun expiresAtEpochMs(login: TriLoginResult, nowEpochMs: Long): Long =
        nowEpochMs + login.expiresInSeconds * 1000

    fun isExpired(expiresAtEpochMs: Long, nowEpochMs: Long): Boolean =
        expiresAtEpochMs in 1..nowEpochMs

    /** Refresh when under 2 minutes remain but the token is still valid. */
    fun shouldRefresh(expiresAtEpochMs: Long, nowEpochMs: Long): Boolean =
        expiresAtEpochMs > nowEpochMs && expiresAtEpochMs - nowEpochMs <= 120_000

    fun minutesRemaining(expiresAtEpochMs: Long, nowEpochMs: Long): Long =
        if (expiresAtEpochMs <= nowEpochMs) 0 else (expiresAtEpochMs - nowEpochMs) / 60_000

    private fun extractString(body: String, key: String): String? {
        val match = Regex("\"$key\"\\s*:\\s*\"([^\"]*)\"").find(body) ?: return null
        return match.groupValues[1]
    }

    private fun extractLong(body: String, key: String): Long? {
        val match = Regex("\"$key\"\\s*:\\s*(\\d+)").find(body) ?: return null
        return match.groupValues[1].toLongOrNull()
    }
}
