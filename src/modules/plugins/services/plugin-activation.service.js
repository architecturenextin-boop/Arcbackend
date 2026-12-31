import { prisma } from "../../../config/db.js";
import { consumeStudentActivationAttempt } from "../middlewares/plugin-activation.middleware.js";
import { hashLicenseKey } from "../utils/plugin-license-key.js";
import { bindPluginDevice, hashDeviceId, lockPluginLicense } from "./plugin-license.service.js";
import { enqueuePluginEvent, PluginEventType } from "../events/plugin-events.js";
import { studentPluginWhere } from "./plugin-access.service.js";

const eligible = { plugin: { published: true }, user: { role: "STUDENT", is_verified: true } };

export async function activatePlugin(input, { legacy = false } = {}) {
  const where = { ...eligible, activation_key_hash: hashLicenseKey(input.activation_key) };
  const license = await prisma.pluginCatalogLicense.findFirst({ where, select: { id: true, user_id: true, plugin_id: true } });
  if (!license) return { status: "INVALID_LICENSE" };
  if (!await consumeStudentActivationAttempt(license.user_id)) return { status: "RATE_LIMIT", plugin_id: license.plugin_id };

  if (!legacy && license.plugin_id !== input.plugin_id) return { status: "INVALID_LICENSE" };

  const deviceHash = hashDeviceId(input.device_id);
  return prisma.$transaction(async (tx) => {
    await lockPluginLicense(tx, license.id);
    const authorized = {
      ...where, id: license.id, user_id: license.user_id, plugin_id: license.plugin_id,
      plugin: studentPluginWhere(license.user_id),
    };
    const current = await tx.pluginCatalogLicense.findFirst({
      where: authorized, select: { device_id_hash: true },
    });
    if (!current) return { status: "INVALID_LICENSE" };
    // Older installers only check the plugin after receiving the response.
    if (legacy && !current.device_id_hash) return { status: "UPDATE_REQUIRED" };
    if (current.device_id_hash && current.device_id_hash !== deviceHash) {
      return { status: "DEVICE_MISMATCH" };
    }

    const approval = await bindPluginDevice(tx, authorized, deviceHash, input.device_name, input.operating_system);
    if (approval.status === "ACTIVATED") {
      await enqueuePluginEvent(tx, PluginEventType.ACTIVATION_COMPLETED, {
        license_id: license.id, plugin_id: license.plugin_id, user_id: license.user_id,
        newly_registered: approval.newly_registered,
      });
    }
    return { ...approval, plugin_id: license.plugin_id };
  });
}
