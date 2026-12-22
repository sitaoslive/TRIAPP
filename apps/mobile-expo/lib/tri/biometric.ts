import { requireOptionalNativeModule } from "expo";
import type * as LocalAuthModule from "expo-local-authentication";
import { Platform } from "react-native";

const LocalAuth: typeof LocalAuthModule | null =
  Platform.OS !== "web" && requireOptionalNativeModule("ExpoLocalAuthentication")
    ? require("expo-local-authentication")
    : null;

export type BiometricAvailability = "available" | "not_enrolled" | "unsupported";

export async function biometricAvailability(): Promise<BiometricAvailability> {
  if (!LocalAuth) return "unsupported";
  try {
    // A device PIN, pattern or password counts: the prompt falls back to it, so a phone without fingerprints can still prove it is the owner.
    if ((await LocalAuth.getEnrolledLevelAsync()) !== LocalAuth.SecurityLevel.NONE) return "available";
    return (await LocalAuth.hasHardwareAsync()) ? "not_enrolled" : "unsupported";
  } catch {
    return "unsupported";
  }
}

/** Fingerprint, face or the device PIN. Resolves false when cancelled or unavailable: callers fail closed. */
export async function confirmWithBiometrics(reason: string): Promise<boolean> {
  if (!LocalAuth) return false;
  try {
    const result = await LocalAuth.authenticateAsync({ promptMessage: reason, cancelLabel: "Cancel", disableDeviceFallback: false });
    return result.success;
  } catch {
    return false;
  }
}
