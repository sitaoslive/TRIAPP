package studio.trinityai.tri

import org.junit.Assert.*
import org.junit.Test
import studio.trinityai.tri.model.TriDestination
import studio.trinityai.tri.network.TriResponseSummary
import studio.trinityai.tri.security.TriSessionLogic

class TriMobileIntegrityTest {
    @Test fun rejectsPartialAndNestedAuthentication() {
        assertNull(TriSessionLogic.parseLoginResponse("""{"nested":{"token":"x","userId":"o","expiresInSeconds":900}}"""))
        assertNull(TriSessionLogic.parseLoginResponse("""{"token":"x","userId":"o","expiresInSeconds":900.5}"""))
        assertNull(TriSessionLogic.parseLoginResponse("""{"token":"x","userId":"o","expiresInSeconds":900}extra"""))
    }

    @Test fun ownerWorkspaceDiscoveryRejectsOtherRoles() {
        val response = """{"workspaces":[{"role":"owner","workspace":{"id":"a","name":"HQ"}},{"role":"viewer","workspace":{"id":"b","name":"Other"}}]}"""
        assertEquals(listOf("a"), TriResponseSummary.ownerWorkspaces(response).map { it.id })
    }

    @Test fun displaysActualRevenueAndNoRawSecrets() {
        assertEquals("Verified revenue: USD 13.00", TriResponseSummary.render(TriDestination.REVENUE, """{"verifiedRevenueCents":1300,"token":"private"}"""))
        assertNull(TriResponseSummary.render(TriDestination.REVENUE, """{"forecast":500000}"""))
        assertEquals("Requires approval", TriResponseSummary.render(TriDestination.APEX, """{"result":{"summary":"Requires approval","token":"private"}}"""))
    }
}
