import type { Shift } from "@jammu/contracts";
import type { ShiftCertificate } from "@jammu/crypto-qr";

export interface ShiftCredentials {
  shift: Shift;
  shiftCert: ShiftCertificate;
  crewPrivateKey: string;
  crewPubKeyId: string;
  masterPublicKey?: string;
}

export interface SecureStorageBackend {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const SHIFT_CREDS_KEY = "jammu.crew.active_shift_creds.v1";

export class InMemorySecureStorage implements SecureStorageBackend {
  private readonly store = new Map<string, string>();

  async getItemAsync(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async setItemAsync(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async deleteItemAsync(key: string): Promise<void> {
    this.store.delete(key);
  }
}

export function createExpoSecureStorageBackend(): SecureStorageBackend {
  const memoryFallback = new InMemorySecureStorage();

  return {
    async getItemAsync(key: string): Promise<string | null> {
      try {
        const mod = await import("expo-secure-store");
        if (typeof mod.getItemAsync === "function") {
          return await mod.getItemAsync(key);
        }
      } catch {
        // Fallback for web/tests
      }
      return memoryFallback.getItemAsync(key);
    },
    async setItemAsync(key: string, value: string): Promise<void> {
      try {
        const mod = await import("expo-secure-store");
        if (typeof mod.setItemAsync === "function") {
          await mod.setItemAsync(key, value);
          return;
        }
      } catch {
        // Fallback for web/tests
      }
      await memoryFallback.setItemAsync(key, value);
    },
    async deleteItemAsync(key: string): Promise<void> {
      try {
        const mod = await import("expo-secure-store");
        if (typeof mod.deleteItemAsync === "function") {
          await mod.deleteItemAsync(key);
          return;
        }
      } catch {
        // Fallback for web/tests
      }
      await memoryFallback.deleteItemAsync(key);
    },
  };
}

export class ShiftCredentialStore {
  constructor(
    private readonly backend: SecureStorageBackend = createExpoSecureStorageBackend(),
  ) {}

  async save(creds: ShiftCredentials): Promise<void> {
    await this.backend.setItemAsync(SHIFT_CREDS_KEY, JSON.stringify(creds));
  }

  async load(): Promise<ShiftCredentials | null> {
    const raw = await this.backend.getItemAsync(SHIFT_CREDS_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as ShiftCredentials;
    } catch {
      return null;
    }
  }

  async clear(): Promise<void> {
    await this.backend.deleteItemAsync(SHIFT_CREDS_KEY);
  }
}
