package studio.trinityai.tri.worker

import java.util.Base64
import studio.trinityai.tri.network.TriApiClient

/**
 * C-015 (PHASE2 batch 5): offline owner-command queue.
 *
 * Fixes vs audit baseline: queue is no longer in-memory only (persisted via
 * [QueueStore]; production store is Keystore-encrypted, see
 * TriWorkManagerSync.kt), the idempotency key is sent to the server
 * (`Idempotency-Key` header — server-side dedupe for /v1/jarvis/command is
 * still a backend gap, route schema is strict), and a permanently failing
 * head command no longer blocks the queue forever (4xx drop + attempt cap).
 */
data class QueuedOwnerCommand(
    val idempotencyKey: String,
    val workspaceId: String,
    val command: String,
    val attempts: Int = 0,
    val enqueuedAtEpochMs: Long = 0L,
)

interface QueueStore {
    fun load(): List<QueuedOwnerCommand>
    fun save(items: List<QueuedOwnerCommand>)
}

class InMemoryQueueStore(initial: List<QueuedOwnerCommand> = emptyList()) : QueueStore {
    private var items: List<QueuedOwnerCommand> = initial.toList()
    override fun load(): List<QueuedOwnerCommand> = items.toList()
    override fun save(items: List<QueuedOwnerCommand>) {
        this.items = items.toList()
    }
}

/** Pure-Kotlin codec (unit-testable on JVM; org.json stubs throw in local tests). */
object QueuedCommandCodec {
    private fun enc(value: String): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(value.toByteArray(Charsets.UTF_8))

    private fun dec(value: String): String =
        String(Base64.getUrlDecoder().decode(value), Charsets.UTF_8)

    fun encode(items: List<QueuedOwnerCommand>): String =
        items.joinToString("\n") { c ->
            listOf(enc(c.idempotencyKey), enc(c.workspaceId), enc(c.command), c.attempts.toString(), c.enqueuedAtEpochMs.toString())
                .joinToString(".")
        }

    fun decode(raw: String): List<QueuedOwnerCommand> {
        if (raw.isBlank()) return emptyList()
        return raw.lines().filter { it.isNotBlank() }.mapNotNull { line ->
            val parts = line.split(".")
            if (parts.size != 5) return@mapNotNull null
            runCatching {
                QueuedOwnerCommand(
                    idempotencyKey = dec(parts[0]),
                    workspaceId = dec(parts[1]),
                    command = dec(parts[2]),
                    attempts = parts[3].toInt(),
                    enqueuedAtEpochMs = parts[4].toLong(),
                )
            }.getOrNull()
        }
    }
}

data class FlushResult(
    val synced: Int,
    val droppedPermanent: Int,
    val remaining: Int,
    val stoppedOnTransient: Boolean,
)

class TriOfflineSyncCoordinator(
    private val store: QueueStore,
    private val sender: (QueuedOwnerCommand, String) -> Int,
) {
    constructor(apiClient: TriApiClient) : this(InMemoryQueueStore(), { cmd, token ->
        apiClient.sendApexCommand(cmd.workspaceId, cmd.command, token, cmd.idempotencyKey).first
    })

    constructor(store: QueueStore, apiClient: TriApiClient) : this(store, { cmd, token ->
        apiClient.sendApexCommand(cmd.workspaceId, cmd.command, token, cmd.idempotencyKey).first
    })

    /** Returns false when the idempotency key is already queued (dedupe). */
    fun enqueue(command: QueuedOwnerCommand): Boolean {
        val items = store.load().toMutableList()
        if (items.any { it.idempotencyKey == command.idempotencyKey }) return false
        items.add(command)
        store.save(items)
        return true
    }

    fun pendingCount(): Int = store.load().size

    fun flush(bearerToken: String): Int = flushDetailed(bearerToken).synced

    fun flushDetailed(bearerToken: String): FlushResult {
        require(bearerToken.isNotBlank()) { "Bearer token required (fail-closed)" }
        val items = store.load().toMutableList()
        var synced = 0
        var dropped = 0
        var stoppedOnTransient = false
        while (items.isNotEmpty()) {
            val next = items.first()
            if (next.attempts >= MAX_ATTEMPTS) {
                items.removeAt(0)
                dropped += 1
                continue
            }
            val status = try {
                sender(next, bearerToken)
            } catch (e: Exception) {
                -1 // network failure: transient
            }
            when {
                status in 200..299 -> {
                    items.removeAt(0)
                    synced += 1
                }
                status in 400..499 && status != 408 && status != 429 -> {
                    // Permanent rejection: drop so it cannot poison the queue.
                    items.removeAt(0)
                    dropped += 1
                }
                else -> {
                    items[0] = next.copy(attempts = next.attempts + 1)
                    stoppedOnTransient = true
                    break
                }
            }
        }
        store.save(items)
        return FlushResult(synced, dropped, items.size, stoppedOnTransient)
    }

    companion object {
        const val MAX_ATTEMPTS = 5
    }
}
