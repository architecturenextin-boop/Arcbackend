import { prisma } from "../../../config/db.js";
import { createHash } from "node:crypto";
import { createLicenseKey, readLicenseKey } from "../utils/plugin-license-key.js";
import { enqueuePluginEvent, PluginEventType } from "../events/plugin-events.js";
import { studentPluginWhere } from "./plugin-access.service.js";

function licenseWhere(userId, pluginId) {
  return { user_id_plugin_id: { user_id: userId, plugin_id: pluginId } };
}

function installationDetails(license) {
  if (!license?.activated_at) return null;
  return {
    device_id: license.device_id_hash,
    device_name: license.device_name,
    operating_system: license.operating_system,
    activated_at: license.activated_at,
  };
}

export async function getPluginLicenseDetails(userId, pluginId) {
  const license = await prisma.pluginCatalogLicense.findUnique({ where: licenseWhere(userId, pluginId) });
  return { activation_key: readLicenseKey(license), installation: installationDetails(license) };
}

export function hashDeviceId(deviceId) {
  return createHash("sha256").update(deviceId).digest("hex");
}

export async function lockPluginLicense(tx, id) {
  await tx.$queryRaw`SELECT id FROM plugin_catalog_licenses WHERE id = ${id}::uuid FOR UPDATE`;
}

export async function bindPluginDevice(tx, eligibleLicense, deviceHash, device_name, operating_system) {
  // The conditional update locks the row and allows exactly one first registration.
  const registered = await tx.pluginCatalogLicense.updateMany({
    where: { ...eligibleLicense, device_id_hash: null },
    data: {
      device_id_hash: deviceHash,
      device_name,
      operating_system,
      activated_at: new Date(),
    },
  });

  const license = await tx.pluginCatalogLicense.findFirst({ where: eligibleLicense });
  if (!license) return { status: "INVALID_LICENSE" };
  if (license.device_id_hash !== deviceHash) return { status: "DEVICE_MISMATCH" };

  return {
    status: "ACTIVATED",
    newly_registered: registered.count === 1,
    installation: installationDetails(license),
  };
}

export async function issuePluginActivationKey(userId, pluginId) {
  if (!await prisma.plugin.findFirst({ where: { id: pluginId, ...studentPluginWhere(userId) }, select: { id: true } })) {
    throw Object.assign(new Error("Plugin not available."), { statusCode: 404 });
  }
  const where = licenseWhere(userId, pluginId);
  const existing = await prisma.pluginCatalogLicense.findUnique({ where });
  if (existing) return readLicenseKey(existing);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const license = await tx.pluginCatalogLicense.create({
        data: { user_id: userId, plugin_id: pluginId, ...createLicenseKey() },
      });
      await enqueuePluginEvent(tx, PluginEventType.LICENSE_GENERATED, {
        user_id: userId, plugin_id: pluginId, license_id: license.id,
      });
      return license;
    });
    return readLicenseKey(created);
  } catch (error) {
    // Concurrent first downloads may compete to create the same license.
    // The database unique constraint chooses the permanent key.
    if (error.code === "P2002") {
      const winner = await prisma.pluginCatalogLicense.findUnique({ where });
      if (winner) return readLicenseKey(winner);
    }
    throw error;
  }
}
