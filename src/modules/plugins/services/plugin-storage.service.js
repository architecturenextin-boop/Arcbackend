import { createHash, createHmac, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../../../config/env.js";
import { r2Service } from "../../../services/r2.service.js";

const localDirectory = fileURLToPath(new URL("../../../../private-uploads/plugins/", import.meta.url));
export const encryptedPrefix = "plugins/v1/";

// R2 requires the same customer key for PUT, HEAD and GET, even on a public bucket.
export function installerEncryption(key) {
  if (config.pluginLicenseSecret.length < 32) {
    throw storageError("Set a persistent PLUGIN_LICENSE_SECRET of at least 32 characters.", 503);
  }
  const customerKey = createHmac("sha256", config.pluginLicenseSecret)
    .update("r2-installer:" + key).digest();
  return {
    SSECustomerAlgorithm: "AES256",
    SSECustomerKey: customerKey.toString("base64"),
    SSECustomerKeyMD5: createHash("md5").update(customerKey).digest("base64"),
  };
}

function storageError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function localPath(key) {
  if (!/^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(key)) {
    throw storageError("Invalid installer storage key.", 500);
  }
  return path.join(localDirectory, key);
}

export async function storeInstaller(file) {
  if (!file?.size) throw storageError("Choose a non-empty installer file.", 400);
  const filename = path.basename(file.originalname.replace(/\\/g, "/")).replace(/[\x00-\x1f\x7f]/g, "");
  if (!filename || filename.length > 200) throw storageError("Installer filename must be 200 characters or fewer.", 400);

  let key = randomUUID() + path.extname(filename).toLowerCase();
  let storage = "LOCAL";
  let bucket = null;

  if (config.r2.bucketName) {
    bucket = config.r2.bucketName;
    if (!r2Service.isConfigured(bucket)) {
      throw storageError("Configure R2 credentials for plugin uploads.", 503);
    }
    key = encryptedPrefix + key;
    await r2Service.uploadFile({
      key, filePath: file.path, contentType: "application/octet-stream",
      bucketName: bucket, encryption: installerEncryption(key),
    });
    storage = "R2";
  } else {
    if (process.env.VERCEL) throw storageError("Configure R2_BUCKET_NAME before uploading installers.", 503);
    await fs.mkdir(localDirectory, { recursive: true });
    await fs.copyFile(file.path, localPath(key));
  }

  return {
    installer_file_name: filename,
    installer_size: file.size,
    installer_storage: storage,
    installer_key: key,
    installer_bucket: bucket,
  };
}

export async function discardInstaller(plugin) {
  if (!plugin) return;
  try {
    if (plugin.installer_storage === "R2") {
      await r2Service.deleteObject({ key: plugin.installer_key, bucketName: plugin.installer_bucket });
    } else {
      await fs.rm(localPath(plugin.installer_key), { force: true });
    }
  } catch (error) {
    console.warn("Could not remove replaced plugin installer:", plugin.installer_key, error.code || error.name);
  }
}

export async function discardUpload(file) {
  if (file?.path) {
    await fs.rm(file.path, { force: true }).catch(() => {});
  }
}

export async function assertInstallerAvailable(plugin) {
  if (plugin.installer_storage === "R2") {
    const key = plugin.installer_key;
    const encryption = key.startsWith(encryptedPrefix) ? installerEncryption(key) : undefined;
    if (!await r2Service.objectExists(key, plugin.installer_bucket, encryption)) {
      throw storageError("The installer file is unavailable.", 404);
    }
    return;
  }

  try {
    await fs.access(localPath(plugin.installer_key));
  } catch {
    throw storageError("The installer file is unavailable.", 404);
  }
}

export async function sendInstaller(plugin, res, next) {
  if (plugin.installer_storage === "R2") {
    if (plugin.installer_key.startsWith(encryptedPrefix)) {
      const body = await r2Service.openDownload({
        key: plugin.installer_key,
        bucketName: plugin.installer_bucket,
        encryption: installerEncryption(plugin.installer_key),
      });
      res.attachment(plugin.installer_file_name);
      res.type("application/octet-stream");
      res.set("Cache-Control", "private, no-store");
      return pipeline(body, res);
    }
    const downloadUrl = await r2Service.getPresignedDownloadUrl({
      key: plugin.installer_key,
      bucketName: plugin.installer_bucket,
      attachment: true,
      filename: plugin.installer_file_name,
      expiresIn: 300,
    });
    return res.json({ success: true, data: { download_url: downloadUrl } });
  }

  const filePath = localPath(plugin.installer_key);
  res.type("application/octet-stream");
  return res.download(filePath, plugin.installer_file_name, (error) => {
    if (error) next(error);
  });
}
