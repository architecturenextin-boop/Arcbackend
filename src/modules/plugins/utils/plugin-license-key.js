import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { config } from "../../../config/env.js";

function encryptionKey() {
  if (!config.pluginLicenseSecret) {
    throw Object.assign(new Error("Plugin license encryption is not configured."), { statusCode: 503 });
  }
  return createHash("sha256").update(config.pluginLicenseSecret).digest();
}

export function createLicenseKey() {
  const key = "ARCH-" + randomBytes(16).toString("hex").toUpperCase().match(/.{4}/g).join("-");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);

  return {
    activation_key_hash: hashLicenseKey(key),
    activation_key_encrypted: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64"),
  };
}

export function hashLicenseKey(key) {
  return createHash("sha256").update(key).digest("hex");
}

export function readLicenseKey(license) {
  if (!license) return null;
  const bytes = Buffer.from(license.activation_key_encrypted, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}
