import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { safeStorage } from "electron";
type Protection = Pick<
  typeof safeStorage,
  "isEncryptionAvailable" | "encryptString" | "decryptString"
>;
export function vault(path: string, storage: Protection) {
  return {
    read() {
      try {
        if (storage.isEncryptionAvailable() && existsSync(path))
          return storage.decryptString(readFileSync(path));
      } catch {
        /* Locked keychain: retain ciphertext for the next launch. */
      }
      return "";
    },
    save(key: string) {
      if (!storage.isEncryptionAvailable()) {
        // Leave any existing protected credential untouched when the keychain is locked.
        return false;
      }
      const bytes = storage.encryptString(key);
      writeFileSync(path + ".tmp", bytes, { mode: 0o600 });
      renameSync(path + ".tmp", path);
      return true;
    },
  };
}
