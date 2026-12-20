package studio.trinityai.tri

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import studio.trinityai.tri.model.TriDestination
import studio.trinityai.tri.push.PushAvailability
import studio.trinityai.tri.push.TriPushPolicy
import studio.trinityai.tri.push.TriPushRegistrar
import studio.trinityai.tri.security.BiometricAvailability
import studio.trinityai.tri.security.BiometricDecision
import studio.trinityai.tri.security.BiometricPolicy
import studio.trinityai.tri.widget.TriWidgetAction
import studio.trinityai.tri.worker.InMemoryQueueStore
import studio.trinityai.tri.worker.QueuedCommandCodec
import studio.trinityai.tri.worker.QueuedOwnerCommand
import studio.trinityai.tri.worker.TriOfflineSyncCoordinator

/** C-015 PHASE2: pure-logic unit tests (JVM). Device behavior not claimed. */
class TriPhase2Test {
    private fun cmd(key: String) = QueuedOwnerCommand(key, "ws-1", "command-$key", 0, 123L)

    @Test
    fun queuePersistsThroughStoreAndDedupes() {
        val store = InMemoryQueueStore()
        val coordinator = TriOfflineSyncCoordinator(store) { _, _ -> 200 }
        assertTrue(coordinator.enqueue(cmd("k1")))
        assertFalse(coordinator.enqueue(cmd("k1")))
        assertEquals(1, coordinator.pendingCount())
        // A new coordinator over the same store sees the queue (process death).
        val revived = TriOfflineSyncCoordinator(store) { _, _ -> 200 }
        assertEquals(1, revived.pendingCount())
        assertEquals(1, revived.flush("token"))
        assertEquals(0, revived.pendingCount())
    }

    @Test
    fun permanentFailureDropsHeadInsteadOfPoisoningQueue() {
        val statuses = ArrayDeque(listOf(400, 200))
        val coordinator = TriOfflineSyncCoordinator(InMemoryQueueStore()) { _, _ -> statuses.removeFirst() }
        coordinator.enqueue(cmd("bad"))
        coordinator.enqueue(cmd("good"))
        val result = coordinator.flushDetailed("token")
        assertEquals(1, result.synced)
        assertEquals(1, result.droppedPermanent)
        assertEquals(0, result.remaining)
    }

    @Test
    fun transientFailureStopsAndIncrementsAttempts() {
        val coordinator = TriOfflineSyncCoordinator(InMemoryQueueStore()) { _, _ -> 503 }
        coordinator.enqueue(cmd("k1"))
        coordinator.enqueue(cmd("k2"))
        val result = coordinator.flushDetailed("token")
        assertEquals(0, result.synced)
        assertEquals(2, result.remaining)
        assertTrue(result.stoppedOnTransient)
    }

    @Test
    fun attemptCapDropsExhaustedCommand() {
        val store = InMemoryQueueStore(
            listOf(QueuedOwnerCommand("old", "ws-1", "x", TriOfflineSyncCoordinator.MAX_ATTEMPTS, 0L)),
        )
        val coordinator = TriOfflineSyncCoordinator(store) { _, _ -> 200 }
        val result = coordinator.flushDetailed("token")
        assertEquals(1, result.droppedPermanent)
        assertEquals(0, result.remaining)
    }

    @Test
    fun codecRoundTripsSpecialCharacters() {
        val items = listOf(
            QueuedOwnerCommand("k.1", "ws|a", "Pausa ñandú — \$5/día\nlínea2", 2, 999L),
            cmd("k2"),
        )
        assertEquals(items, QueuedCommandCodec.decode(QueuedCommandCodec.encode(items)))
        assertEquals(emptyList<QueuedOwnerCommand>(), QueuedCommandCodec.decode(""))
        assertEquals(emptyList<QueuedOwnerCommand>(), QueuedCommandCodec.decode("garbage"))
    }

    @Test
    fun biometricPolicyFailsClosed() {
        assertEquals(
            BiometricDecision.NO_STORED_SESSION,
            BiometricPolicy.decide(false, BiometricAvailability.AVAILABLE),
        )
        assertEquals(
            BiometricDecision.PROMPT,
            BiometricPolicy.decide(true, BiometricAvailability.AVAILABLE),
        )
        assertEquals(
            BiometricDecision.FAIL_CLOSED_UNAVAILABLE,
            BiometricPolicy.decide(true, BiometricAvailability.NONE_ENROLLED),
        )
        assertEquals(
            BiometricDecision.FAIL_CLOSED_UNAVAILABLE,
            BiometricPolicy.decide(true, BiometricAvailability.NO_HARDWARE),
        )
    }

    @Test
    fun pushPolicyAllowlistAndFixedCopyOnly() {
        val notice = TriPushPolicy.sanitize(
            mapOf("type" to "approval_pending", "title" to "Revenue USD 999 secret"),
        )
        assertEquals("approval_pending", notice?.type)
        assertFalse(notice!!.body.contains("999"))
        assertFalse(notice.title.contains("999"))
        assertNull(TriPushPolicy.sanitize(mapOf("type" to "marketing_blast")))
        assertNull(TriPushPolicy.sanitize(emptyMap()))
        assertEquals(
            PushAvailability.UNAVAILABLE_NO_GOOGLE_SERVICES,
            TriPushRegistrar.availability(0),
        )
        assertEquals(PushAvailability.READY, TriPushRegistrar.availability(1))
    }

    @Test
    fun widgetActionsMapAndRequireAuth() {
        assertEquals(TriWidgetAction.BRIEFING, TriWidgetAction.fromExtra("briefing"))
        assertEquals(TriDestination.CONTROL, TriWidgetAction.fromExtra("emergency_pause")?.destination)
        assertNull(TriWidgetAction.fromExtra("open_lex_vault"))
        assertNull(TriWidgetAction.fromExtra(null))
        assertTrue(TriWidgetAction.entries.all { it.requiresAuth })
    }
}
