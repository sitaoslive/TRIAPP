package studio.trinityai.tri

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import studio.trinityai.tri.widget.TriWidgetState
import studio.trinityai.tri.worker.QueuedOwnerCommand
import studio.trinityai.tri.worker.TriOfflineSyncCoordinator
import studio.trinityai.tri.network.TriApiClient

class TriRemediationTest {
    @Test
    fun widgetNeverShowsSensitiveDataWhenLocked() {
        val banner = TriWidgetState().visibleBanner(true, "Revenue USD 999")
        assertTrue(!banner.contains("999"))
    }

    @Test
    fun offlineQueueDedupesByIdempotencyKey() {
        val coordinator = TriOfflineSyncCoordinator(TriApiClient("https://example.invalid"))
        val cmd = QueuedOwnerCommand("k1", "ws-1", "hola")
        coordinator.enqueue(cmd)
        coordinator.enqueue(cmd)
        assertEquals(1, coordinator.pendingCount())
    }
}
