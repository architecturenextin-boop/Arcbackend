import assert from "node:assert/strict";
import test from "node:test";
import { config } from "../src/config/env.js";
import { r2Service } from "../src/services/r2.service.js";
import { startUpload, completeUpload, cancelUpload } from "../src/modules/plugins/services/plugin-multipart.service.js";
import { installerEncryption } from "../src/modules/plugins/services/plugin-storage.service.js";

const file = { filename: "Installer.zip", size: 1024 ** 3, course_id: "course" };

test("private multipart upload in the media bucket", async (t) => {
  const originalClient = r2Service.client;
  const originalConfig = { ...config.r2 };
  const originalSecret = config.pluginLicenseSecret;
  t.after(() => {
    r2Service.client.destroy();
    r2Service.client = originalClient;
    Object.assign(config.r2, originalConfig);
    config.pluginLicenseSecret = originalSecret;
  });
  config.pluginLicenseSecret = "test".repeat(12);
  Object.assign(config.r2, {
    bucketName: "shared", endpoint: "https://test.r2.cloudflarestorage.com",
    accessKeyId: "test", secretAccessKey: "test",
  });
  r2Service.initClient();
  const commands = [];
  const parts = [];
  let storedSize = file.size;
  t.mock.method(r2Service.client, "send", async command => {
    commands.push(command);
    switch (command.constructor.name) {
      case "CreateMultipartUploadCommand": return { UploadId: "upload" };
      case "ListPartsCommand": return { Parts: parts };
      case "HeadObjectCommand": return { ContentLength: storedSize };
      case "CompleteMultipartUploadCommand":
      case "AbortMultipartUploadCommand":
      case "DeleteObjectCommand": return {};
      default: throw new Error("Unexpected R2 operation");
    }
  });

  await assert.rejects(startUpload({ ...file, size: file.size + 1 }, "admin"), { statusCode: 413 });
  await assert.rejects(startUpload({ ...file, filename: "file.txt" }, "admin"), { statusCode: 400 });
  assert.equal(commands.length, 0);
  const { urls, headers, token, partSize } = await startUpload(file, "admin");
  const { Bucket, Key, SSECustomerKey } = commands[0].input;
  assert.equal(Bucket, "shared");
  assert.match(Key, /^plugins\/v1\/.+\.zip$/);
  assert.equal(SSECustomerKey, installerEncryption(Key).SSECustomerKey);
  assert.equal(headers["x-amz-server-side-encryption-customer-key"], SSECustomerKey);
  assert.equal(urls.length, 103);
  for (const [index, url] of urls.entries()) {
    const { searchParams, pathname } = new URL(url);
    assert.equal(pathname, "/" + Key);
    assert.equal(searchParams.get("partNumber"), String(index + 1));
    assert.equal(searchParams.get("uploadId"), "upload");
    assert.equal(searchParams.has("x-amz-checksum-crc32"), false);
    assert.equal(decodeURIComponent(url).includes(SSECustomerKey), false);
    const signed = searchParams.get("X-Amz-SignedHeaders").split(";");
    for (const header of ["content-length", ...Object.keys(headers)]) assert.ok(signed.includes(header));
    parts.push({ PartNumber: index + 1, ETag: String(index), Size: Math.min(partSize, file.size - index * partSize) });
  }
  await assert.rejects(cancelUpload(token, "other"), { statusCode: 403 });
  await assert.rejects(completeUpload(token + "bad", "admin", "course"), { statusCode: 403 });
  await assert.rejects(completeUpload(token, "admin", "other"), { statusCode: 409 });
  assert.equal(commands.length, 1);
  parts[0].Size--;
  await assert.rejects(completeUpload(token, "admin", "course"), { statusCode: 400 });
  assert.equal(commands.at(-1).constructor.name, "ListPartsCommand");
  parts[0].Size++;
  const installer = await completeUpload(token, "admin", "course");
  assert.equal(installer.installer_size, file.size);
  assert.equal(installer.installer_key, Key);
  assert.equal(commands.at(-1).input.SSECustomerKey, SSECustomerKey);

  const replacement = await startUpload(file, "admin");
  storedSize--;
  await assert.rejects(completeUpload(replacement.token, "admin", "course"), { statusCode: 502 });
  assert.equal(commands.at(-1).constructor.name, "DeleteObjectCommand");
  assert.notEqual(commands.at(-1).input.Key, Key);
  const canceled = await startUpload({ ...file, size: 10 }, "admin");
  await cancelUpload(canceled.token, "admin");
  assert.equal(commands.at(-1).constructor.name, "AbortMultipartUploadCommand");
});
