import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../../../config/env.js";
import { r2Service } from "../../../services/r2.service.js";

const localDirectory = fileURLToPath(new URL("../../../../private-uploads/plugins/", import.meta.url));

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

  const key = randomUUID() + path.extname(filename).toLowerCase();
  let storage = "LOCAL";
  let bucket = null;

  if (config.pluginR2BucketName) {
    bucket = config.pluginR2BucketName;
    if (bucket === config.r2.bucketName || !r2Service.isConfigured(bucket)) {
      throw storageError("Configure a separate private R2 bucket for plugin installers.", 503);
    }
    await r2Service.uploadFile({ key, filePath: file.path, contentType: "application/octet-stream", bucketName: bucket });
    storage = "R2";
  } else {
    if (process.env.VERCEL) throw storageError("Configure private plugin storage before uploading installers.", 503);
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
    if (!await r2Service.objectExists(plugin.installer_key, plugin.installer_bucket)) {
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
