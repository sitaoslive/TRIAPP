package studio.trinityai.tri

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import studio.trinityai.tri.network.TriApiClient
import studio.trinityai.tri.security.TriSessionLogic

/** C-015/C-021 PHASE3: pure-logic JVM tests. Device behavior not claimed. */
class TriPhase3Test {
    @Test
    fun loginResponseParsesStrictly() {
        val parsed = TriSessionLogic.parseLoginResponse(
            """{"token":"abc.def.ghi","tokenType":"Bearer","expiresInSeconds":900,"userId":"owner-1"}""",
        )
        assertEquals("owner-1", parsed?.userId)
        assertEquals(900L, parsed?.expiresInSeconds)
        assertNull(TriSessionLogic.parseLoginResponse("""{"token":"","userId":"o","expiresInSeconds":900}"""))
        assertNull(TriSessionLogic.parseLoginResponse("""{"token":"t","userId":"o"}"""))
        assertNull(TriSessionLogic.parseLoginResponse("not json"))
        assertNull(
            TriSessionLogic.parseLoginResponse(
                """{"token":"t","userId":"o","expiresInSeconds":999999}""",
            ),
        )
    }

    @Test
    fun expiryAndRefreshMath() {
        val login = TriSessionLogic.parseLoginResponse(
            """{"token":"t","userId":"o","expiresInSeconds":900}""",
        )!!
        val expiresAt = TriSessionLogic.expiresAtEpochMs(login, 1_000_000L)
        assertEquals(1_900_000L, expiresAt)
        assertFalse(TriSessionLogic.isExpired(expiresAt, 1_899_999L))
        assertTrue(TriSessionLogic.isExpired(expiresAt, 1_900_000L))
        assertFalse(TriSessionLogic.shouldRefresh(expiresAt, 1_000_000L))
        assertTrue(TriSessionLogic.shouldRefresh(expiresAt, expiresAt - 60_000L))
        assertFalse(TriSessionLogic.shouldRefresh(expiresAt, expiresAt + 1))
        assertEquals(15L, TriSessionLogic.minutesRemaining(expiresAt, 1_000_000L))
        assertEquals(0L, TriSessionLogic.minutesRemaining(expiresAt, expiresAt + 5))
    }

    @Test
    fun apiBaseUrlGuardStillFailClosed() {
        assertEquals(
            "https://api.example.com",
            TriApiClient.validateBaseUrl("https://api.example.com/"),
        )
        for (bad in listOf(
            "http://api.example.com",
            "https://localhost",
            "https://127.0.0.1",
            "https://user:pass@api.example.com",
        )) {
            var rejected = false
            try {
                TriApiClient.validateBaseUrl(bad)
            } catch (e: IllegalArgumentException) {
                rejected = true
            }
            assertTrue("must reject $bad", rejected)
        }
    }
}
