package studio.trinityai.tri.security

/**
 * Master Directive Part X & XIII (Sections 19, 28):
 * Ephemeral in-memory biometric session guard.
 * Never persists raw bearer tokens in unencrypted SharedPreferences or embeds API keys.
 */
class BiometricSessionGuard {
    @Volatile
    private var unlocked: Boolean = false

    @Volatile
    private var ephemeralBearerToken: String? = null

    fun isUnlocked(): Boolean = unlocked && !ephemeralBearerToken.isNullOrBlank()

    fun unlockWithVerifiedOwnerToken(token: String) {
        require(token.isNotBlank()) { "Owner bearer token must not be blank" }
        ephemeralBearerToken = token.trim()
        unlocked = true
    }

    fun requireBearerToken(): String {
        check(isUnlocked()) { "Biometric owner unlock required (fail-closed)" }
        return requireNotNull(ephemeralBearerToken)
    }

    fun lockAndWipe() {
        ephemeralBearerToken = null
        unlocked = false
    }
}
