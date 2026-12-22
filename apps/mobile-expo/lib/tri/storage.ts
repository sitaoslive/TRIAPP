import AsyncStorage from "@react-native-async-storage/async-storage";
import { requireOptionalNativeModule } from "expo";
import type * as SecureStoreModule from "expo-secure-store";

// Present only once the native shell includes it; without it the session is kept in memory for this launch.
const SecureStore: typeof SecureStoreModule | null = requireOptionalNativeModule("ExpoSecureStore")
  ? require("expo-secure-store")
  : null;

const memory = new Map<string, string>();

/** Whether credentials survive an app restart on this device (Android Keystore / iOS Keychain). */
export const secureStorageAvailable = SecureStore !== null;

export const secureStorage = {
  async get(key: string): Promise<string | null> {
    if (!SecureStore) return memory.get(key) ?? null;
    try { return await SecureStore.getItemAsync(key); } catch { return null; }
  },
  async set(key: string, value: string): Promise<void> {
    if (!SecureStore) { memory.set(key, value); return; }
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  },
  async remove(key: string): Promise<void> {
    if (!SecureStore) { memory.delete(key); return; }
    try { await SecureStore.deleteItemAsync(key); } catch { /* already gone */ }
  },
};

/** Non-secret preferences and the read-only offline cache. */
export const prefs = {
  async get(key: string): Promise<string | null> {
    try { return await AsyncStorage.getItem(key); } catch { return null; }
  },
  async set(key: string, value: string): Promise<void> {
    try { await AsyncStorage.setItem(key, value); } catch { /* storage full: the app still works online */ }
  },
  async remove(key: string): Promise<void> {
    try { await AsyncStorage.removeItem(key); } catch { /* ignore */ }
  },
  async removeByPrefix(prefix: string): Promise<void> {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const mine = keys.filter((k) => k.startsWith(prefix));
      if (mine.length) await AsyncStorage.multiRemove(mine);
    } catch { /* ignore */ }
  },
};
