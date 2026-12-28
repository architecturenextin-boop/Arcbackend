import { randomUUID } from "node:crypto";
import path from "node:path";
import jwt from "jsonwebtoken";
import { z } from "zod";
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  HeadObjectCommand, ListPartsCommand, S3Client, UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "../../../config/env.js";
import { r2Service } from "../../../services/r2.service.js";
import { installerExtensions, maxInstallerSize } from "../middlewares/plugin-upload.middleware.js";
import { discardInstaller, encryptedPrefix, installerEncryption } from "./plugin-storage.service.js";

const partSize = 10 * 1024 ** 2;
const audience = "plugin-multipart";
const uploadSchema = z.object({
  filename: z.string().min(1).max(200).regex(/^[^/\\\x00-\x1f\x7f]+$/),
  size: z.number().int().positive(),
});

function uploadError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function readSession(token, userId) {
  try {
    return jwt.verify(token, config.pluginLicenseSecret, {
      algorithms: ["HS256"], audience, subject: userId,
    });
  } catch {
    throw uploadError("Invalid or expired upload. Start the upload again.", 403);
  }
}

async function abortUpload(target) {
  try {
    await r2Service.client.send(new AbortMultipartUploadCommand(target));
  } catch (error) {
    if (error.name !== "NoSuchUpload") throw error;
  }
}

export async function startUpload(body, userId) {
  const { filename, size } = uploadSchema.parse(body);
  const extension = path.extname(filename).toLowerCase();
  if (!installerExtensions.has(extension)) throw uploadError("Invalid file extension");
  if (size > maxInstallerSize) throw uploadError("Installer exceeds 1 GB.", 413);
  if (!r2Service.isConfigured()) throw uploadError("Configure R2 for plugin uploads.", 503);

  const Key = encryptedPrefix + randomUUID() + extension;
  const Bucket = config.r2.bucketName;
  const encryption = installerEncryption(Key);
  const { UploadId } = await r2Service.client.send(new CreateMultipartUploadCommand({
    Bucket, Key, ...encryption, ContentType: "application/octet-stream", CacheControl: "private, no-store",
  }));
  const target = { Bucket, Key, UploadId };
  try {
    const token = jwt.sign({ target, filename, size, courseId: body.course_id }, config.pluginLicenseSecret, {
      subject: userId, audience, expiresIn: "2h",
    });
    // Only the authenticated uploader receives this new object's SSE-C headers.
    const headers = {
      "x-amz-server-side-encryption-customer-algorithm": encryption.SSECustomerAlgorithm,
      "x-amz-server-side-encryption-customer-key": encryption.SSECustomerKey,
      "x-amz-server-side-encryption-customer-key-md5": encryption.SSECustomerKeyMD5,
    };
    // The browser supplies the bytes later. The SDK default signs a checksum for an empty body.
    const signer = new S3Client({
      region: "auto", endpoint: config.r2.endpoint, credentials: r2Service.client.config.credentials,
      requestChecksumCalculation: "WHEN_REQUIRED",
    });
    const urls = await Promise.all(Array.from({ length: Math.ceil(size / partSize) }, (_, index) =>
      getSignedUrl(signer, new UploadPartCommand({
        ...target, ...encryption, PartNumber: index + 1,
        ContentLength: Math.min(partSize, size - index * partSize),
      }), { expiresIn: 3600, unhoistableHeaders: new Set(Object.keys(headers)) })
    ));
    return { token, headers, partSize, urls };
  } catch (error) {
    await abortUpload(target);
    throw error;
  }
}

export async function cancelUpload(token, userId) {
  await abortUpload(readSession(token, userId).target);
}

export async function completeUpload(token, userId, courseId) {
  const session = readSession(token, userId);
  if (session.courseId !== courseId) throw uploadError("Course changed during upload.", 409);
  const { target, filename, size } = session;
  const { Bucket, Key } = target;
  const encryption = installerEncryption(Key);
  const { Parts = [], IsTruncated } = await r2Service.client.send(new ListPartsCommand(target));
  if (IsTruncated || Parts.length !== Math.ceil(size / partSize) || Parts.some((part, index) =>
    part.PartNumber !== index + 1 || !part.ETag || part.Size !== Math.min(partSize, size - index * partSize)
  )) {
    throw uploadError("Uploaded parts do not match the selected installer. Retry the upload.");
  }

  await r2Service.client.send(new CompleteMultipartUploadCommand({
    ...target,
    MultipartUpload: { Parts: Parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })) },
  }));
  const installer = {
    installer_storage: "R2", installer_bucket: Bucket, installer_key: Key,
    installer_size: size, installer_file_name: filename,
  };
  try {
    const object = await r2Service.client.send(new HeadObjectCommand({ Bucket, Key, ...encryption }));
    if (object.ContentLength !== size) throw uploadError("Installer size verification failed.", 502);
    return installer;
  } catch (error) {
    await discardInstaller(installer);
    throw error;
  }
}
