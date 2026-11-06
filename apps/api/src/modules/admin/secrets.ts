import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PURPOSE = "mainquest instance settings";

export interface SettingCipher {
  encrypt(name: string, value: string): string;
  /** Throws when the value was stored under a different APP_SECRET, or under another name. */
  decrypt(name: string, stored: string): string;
}

export function createSettingCipher(appSecret: string): SettingCipher {
  // Derived, so that leaking this key says nothing about the one signing sessions.
  const key = Buffer.from(hkdfSync("sha256", appSecret, "", PURPOSE, KEY_BYTES));

  return {
    encrypt(name, value) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
      // Binding the name stops one stored value being passed off as another.
      cipher.setAAD(Buffer.from(name));
      const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    },

    decrypt(name, stored) {
      const data = Buffer.from(stored, "base64");
      const decipher = createDecipheriv(ALGORITHM, key, data.subarray(0, IV_BYTES), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(name));
      decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const body = decipher.update(data.subarray(IV_BYTES + TAG_BYTES));
      return Buffer.concat([body, decipher.final()]).toString("utf8");
    },
  };
}
