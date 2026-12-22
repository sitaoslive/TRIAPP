import AsyncStorage from "@react-native-async-storage/async-storage";

// Browser preview only: the session lives in this tab and is gone when the tab closes.
export const secureStorageAvailable = false;

export const secureStorage = {
  async get(key: string): Promise<string | null> {
    try { return globalThis.sessionStorage.getItem(key); } catch { return null; }
  },
  async set(key: string, value: string): Promise<void> {
    try { globalThis.sessionStorage.setItem(key, value); } catch { /* ignore */ }
  },
  async remove(key: string): Promise<void> {
    try { globalThis.sessionStorage.removeItem(key); } catch { /* ignore */ }
  },
};

export const prefs = {
  async get(key: string): Promise<string | null> {
    try { return await AsyncStorage.getItem(key); } catch { return null; }
  },
  async set(key: string, value: string): Promise<void> {
    try { await AsyncStorage.setItem(key, value); } catch { /* ignore */ }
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
