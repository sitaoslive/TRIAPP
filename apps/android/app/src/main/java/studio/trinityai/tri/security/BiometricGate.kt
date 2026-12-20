package studio.trinityai.tri.security

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity

/**
 * C-015: real BiometricPrompt gate for unlocking a stored owner session.
 * Policy is pure and unit-tested; the prompt itself needs a physical device
 * (or emulator with enrolled fingerprint) to verify — never claimed here.
 * Fail-closed: no stored session or no usable authenticator => stays locked.
 */
enum class BiometricAvailability { AVAILABLE, NONE_ENROLLED, NO_HARDWARE, UNAVAILABLE }

enum class BiometricDecision { PROMPT, NO_STORED_SESSION, FAIL_CLOSED_UNAVAILABLE }

object BiometricPolicy {
    fun decide(hasStoredSession: Boolean, availability: BiometricAvailability): BiometricDecision = when {
        !hasStoredSession -> BiometricDecision.NO_STORED_SESSION
        availability == BiometricAvailability.AVAILABLE -> BiometricDecision.PROMPT
        else -> BiometricDecision.FAIL_CLOSED_UNAVAILABLE
    }
}

class BiometricGate(private val activity: FragmentActivity) {
    private val authenticators =
        BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL

    fun availability(): BiometricAvailability =
        when (BiometricManager.from(activity).canAuthenticate(authenticators)) {
            BiometricManager.BIOMETRIC_SUCCESS -> BiometricAvailability.AVAILABLE
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> BiometricAvailability.NONE_ENROLLED
            BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> BiometricAvailability.NO_HARDWARE
            else -> BiometricAvailability.UNAVAILABLE
        }

    fun authenticate(onSuccess: () -> Unit, onError: (String) -> Unit) {
        val prompt = BiometricPrompt(
            activity,
            ContextCompat.getMainExecutor(activity),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onSuccess()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    onError(errString.toString())
                }
                // onAuthenticationFailed: single attempt rejected; prompt stays open.
            },
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("TRI — Owner unlock")
            .setSubtitle("Biometric or device credential required")
            .setAllowedAuthenticators(authenticators)
            .build()
        prompt.authenticate(info)
    }
}
