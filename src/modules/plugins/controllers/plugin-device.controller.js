import { z } from "zod";
import { prisma } from "../../../config/db.js";
import { errorResponse, successResponse } from "../../../utils/response.js";
import { enqueuePluginEvent, PluginEventType } from "../events/plugin-events.js";
import { lockPluginLicense } from "../services/plugin-license.service.js";

const idSchema = z.string().uuid();
const resetSchema = z.object({
  device_id_hash: z.string().regex(/^[a-f0-9]{64}$/i),
  activated_at: z.string().datetime().nullable(),
});

export class PluginDeviceController {
  static async list(req, res, next) {
    try {
      const id = idSchema.parse(req.params.id);
      if (!await prisma.plugin.findUnique({ where: { id }, select: { id: true } })) {
        return errorResponse(res, "Plugin not found.", 404);
      }
      const devices = await prisma.pluginCatalogLicense.findMany({
        where: { plugin_id: id, user: { role: "STUDENT" } },
        select: {
          id: true, device_id_hash: true, device_name: true, operating_system: true, activated_at: true,
          user: { select: { id: true, full_name: true, first_name: true, last_name: true, email: true } },
        },
        orderBy: { created_at: "desc" },
      });
      return successResponse(res, devices);
    } catch (error) { next(error); }
  }

  static async reset(req, res, next) {
    try {
      const pluginId = idSchema.parse(req.params.id);
      const licenseId = idSchema.parse(req.params.licenseId);
      const expected = resetSchema.parse(req.body);
      const result = await prisma.$transaction(async (tx) => {
        await lockPluginLicense(tx, licenseId);
        const license = await tx.pluginCatalogLicense.findFirst({
          where: { id: licenseId, plugin_id: pluginId, user: { role: "STUDENT" } },
          select: { id: true, user_id: true, device_id_hash: true, activated_at: true },
        });
        if (!license) return "NOT_FOUND";
        if (!license.device_id_hash) return "ALREADY_RESET";
        if (license.device_id_hash !== expected.device_id_hash ||
            (license.activated_at?.toISOString() ?? null) !== expected.activated_at) return "CHANGED";

        await tx.pluginCatalogLicense.update({ where: { id: licenseId }, data: {
          device_id_hash: null, device_name: null, operating_system: null, activated_at: null,
        } });
        await tx.pluginActivationChallenge.deleteMany({ where: { license_id: licenseId } });
        await enqueuePluginEvent(tx, PluginEventType.DEVICE_RESET, {
          plugin_id: pluginId, license_id: licenseId, user_id: license.user_id, admin_id: req.user.id,
          previous_device_id_hash: license.device_id_hash, previous_activated_at: license.activated_at?.toISOString() ?? null,
        });
        return "RESET";
      });
      if (result === "NOT_FOUND") return errorResponse(res, "Student license not found for this plugin.", 404);
      if (result === "CHANGED") return errorResponse(res, "Device registration changed. Refresh and try again.", 409);
      return successResponse(res, { reset: result === "RESET" }, result === "RESET" ? "Device reset successfully." : "Device is already unregistered.");
    } catch (error) { next(error); }
  }
}
