import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { config } from "../../../config/env.js";

function encryptionKey() {
  if (!config.pluginLicenseSecret) throw new Error("Plugin OTP encryption is not configured.");
  return createHmac("sha256", config.pluginLicenseSecret).update("plugin-event-otp-v1").digest();
}

// The queued delivery needs a recoverable OTP until completion. Its verification hash stays separate.
export function protectEventOtp(challengeId, otp) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(challengeId));
  const encrypted = Buffer.concat([cipher.update(otp, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

export function readEventOtp(challengeId, value) {
  const bytes = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(challengeId));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}
