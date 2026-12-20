package studio.trinityai.tri.worker

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import studio.trinityai.tri.network.TriApiClient
import studio.trinityai.tri.security.SecureSessionStore

/**
 * C-015: WorkManager-backed sync. Queue survives process death/reboot
 * (Keystore AES-256-GCM encrypted at rest, same pattern as SecureSessionStore).
 * Fail-closed: without a stored owner session the worker fails and the queue
 * is retained untouched — commands are never sent unauthenticated.
 */
class EncryptedQueueStore(context: Context) : QueueStore {
    private val prefs = context.getSharedPreferences("tri_offline_queue", Context.MODE_PRIVATE)

    override fun load(): List<QueuedOwnerCommand> {
        val ct = prefs.getString(KEY_CT, null) ?: return emptyList()
        val iv = prefs.getString(KEY_IV, null) ?: return emptyList()
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            val plain = String(cipher.doFinal(Base64.decode(ct, Base64.NO_WRAP)), Charsets.UTF_8)
            QueuedCommandCodec.decode(plain)
        } catch (e: Exception) {
            // Corrupt/unreadable queue: fail closed, never crash-loop the worker.
            prefs.edit().clear().apply()
            emptyList()
        }
    }

    override fun save(items: List<QueuedOwnerCommand>) {
        if (items.isEmpty()) {
            prefs.edit().clear().apply()
            return
        }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val ct = cipher.doFinal(QueuedCommandCodec.encode(items).toByteArray(Charsets.UTF_8))
        prefs.edit()
            .putString(KEY_CT, Base64.encodeToString(ct, Base64.NO_WRAP))
            .putString(KEY_IV, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .apply()
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private companion object {
        const val ALIAS = "tri_queue_key"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val KEY_CT = "ct"
        const val KEY_IV = "iv"
    }
}

class TriSyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val token = SecureSessionStore(applicationContext).load()
            ?: return Result.failure() // fail-closed; queue retained for next login
        val apiBaseUrl = inputData.getString(KEY_API_BASE_URL)?.takeIf { it.isNotBlank() }
            ?: DEFAULT_API_BASE_URL
        val coordinator = TriOfflineSyncCoordinator(
            EncryptedQueueStore(applicationContext),
            TriApiClient(apiBaseUrl),
        )
        if (coordinator.pendingCount() == 0) return Result.success()
        val result = coordinator.flushDetailed(token)
        return if (result.stoppedOnTransient && result.remaining > 0) Result.retry() else Result.success()
    }

    companion object {
        const val KEY_API_BASE_URL = "api_base_url"
        const val DEFAULT_API_BASE_URL = "https://trinityai.studio"
    }
}

object TriSyncScheduler {
    private const val UNIQUE_WORK_NAME = "tri-offline-sync"

    fun enqueue(context: Context, apiBaseUrl: String) {
        val request = OneTimeWorkRequestBuilder<TriSyncWorker>()
            .setConstraints(
                Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(),
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .setInputData(Data.Builder().putString(TriSyncWorker.KEY_API_BASE_URL, apiBaseUrl).build())
            .build()
        WorkManager.getInstance(context)
            .enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.KEEP, request)
    }
}
