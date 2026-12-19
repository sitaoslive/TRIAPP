package studio.trinityai.tri.worker

import studio.trinityai.tri.network.TriApiClient

/**
 * Master Directive Part X (Sections 19, 23):
 * Offline-resilient background synchronization contract for TRI.
 * Drains queued owner commands once connectivity returns without duplicating idempotent operations.
 */
data class QueuedOwnerCommand(
    val idempotencyKey: String,
    val workspaceId: String,
    val command: String,
)

class TriOfflineSyncCoordinator(private val apiClient: TriApiClient) {
    private val pendingQueue = ArrayDeque<QueuedOwnerCommand>()

    fun enqueue(command: QueuedOwnerCommand) {
        if (pendingQueue.none { it.idempotencyKey == command.idempotencyKey }) {
            pendingQueue.addLast(command)
        }
    }

    fun pendingCount(): Int = pendingQueue.size

    fun flush(bearerToken: String): Int {
        var synced = 0
        while (pendingQueue.isNotEmpty()) {
            val next = pendingQueue.first()
            val (status, _) = apiClient.sendApexCommand(next.workspaceId, next.command, bearerToken)
            if (status in 200..299) {
                pendingQueue.removeFirst()
                synced += 1
            } else {
                break
            }
        }
        return synced
    }
}
