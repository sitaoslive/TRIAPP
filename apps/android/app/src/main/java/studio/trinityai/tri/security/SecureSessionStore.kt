package studio.trinityai.tri.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * C-010/C-021: bearer token encrypted at rest with an Android Keystore key
 * (AES-256-GCM). Plaintext token never touches SharedPreferences; expiry is
 * enforced on read and logout wipes both ciphertext and expiry.
 */
class SecureSessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("tri_secure_session", Context.MODE_PRIVATE)

    fun save(token: String, expiresAtEpochMs: Long) {
        require(token.isNotBlank()) { "token must not be blank" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val ct = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
        prefs.edit()
            .putString(KEY_CT, Base64.encodeToString(ct, Base64.NO_WRAP))
            .putString(KEY_IV, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .putLong(KEY_EXP, expiresAtEpochMs)
            .apply()
    }

    fun load(nowEpochMs: Long = System.currentTimeMillis()): String? {
        val exp = prefs.getLong(KEY_EXP, 0L)
        if (exp <= nowEpochMs) { clear(); return null }
        val ct = prefs.getString(KEY_CT, null) ?: return null
        val iv = prefs.getString(KEY_IV, null) ?: return null
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            String(cipher.doFinal(Base64.decode(ct, Base64.NO_WRAP)), Charsets.UTF_8)
        } catch (e: Exception) {
            clear(); null
        }
    }

    fun clear() { prefs.edit().clear().apply() }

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
        const val ALIAS = "tri_session_key"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val KEY_CT = "ct"
        const val KEY_IV = "iv"
        const val KEY_EXP = "exp"
    }
}
