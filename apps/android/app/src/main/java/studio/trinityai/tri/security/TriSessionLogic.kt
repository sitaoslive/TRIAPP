package studio.trinityai.tri.security

import org.json.JSONObject
import org.json.JSONTokener

/**
 * C-015/C-021 pure session logic (JVM-testable, no Android deps):
 * login-response parsing, expiry math, refresh decision. Parsing is
 * deliberately strict — a malformed login body never creates a session.
 */
data class TriLoginResult(val token: String, val userId: String, val expiresInSeconds: Long)

object TriSessionLogic {
    /** Parse {"token":"...","userId":"...","expiresInSeconds":900} or null. */
    fun parseLoginResponse(body: String): TriLoginResult? {
        val json = try {
            val tokener = JSONTokener(body)
            val value = tokener.nextValue() as? JSONObject ?: return null
            if (tokener.nextClean() != 0.toChar()) return null
            value
        } catch (_: Exception) { return null }
        val token = json.opt("token") as? String ?: return null
        val userId = json.opt("userId") as? String ?: return null
        val number = json.opt("expiresInSeconds")
        val expires = when (number) { is Int -> number.toLong(); is Long -> number; else -> return null }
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

}
