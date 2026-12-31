import { Router } from "express";
import { z } from "zod";
import { pluginActivationIpLimiter } from "../../../middlewares/rate-limit.middleware.js";
import { requireActivationTransport } from "../middlewares/plugin-activation.middleware.js";
import { activatePlugin } from "../services/plugin-activation.service.js";
import { successResponse } from "../../../utils/response.js";
import { prisma } from "../../../config/db.js";
import { enqueuePluginEvent, PluginEventType } from "../events/plugin-events.js";

const router = Router();
const deviceId = z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9_.:{}-]+$/);
const requestSchema = z.object({
  activation_key: z.string().trim().toUpperCase().regex(/^ARCH-(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/),
  device_id: deviceId,
  device_name: z.string().trim().min(1).max(120),
  operating_system: z.string().trim().min(1).max(120),
}).strict();
const activationSchema = requestSchema.extend({ plugin_id: z.string().uuid().toLowerCase() });

const failures = {
  INVALID_LICENSE: [403, "The activation key is invalid for this plugin or account."],
  DEVICE_MISMATCH: [409, "This plugin is registered to another device."],
  UPDATE_REQUIRED: [426, "Download the latest installer from your student dashboard to register this device."],
  RATE_LIMIT: [429, "Too many attempts. Please wait before trying again."],
};

function activationHandler(schema, legacy = false) {
  return async (req, res, next) => {
    try {
      const input = schema.parse(req.body);
      const result = await activatePlugin(input, { legacy });
      const failure = failures[result.status];
      if (failure) {
        await enqueuePluginEvent(prisma, PluginEventType.ACTIVATION_REJECTED, {
          ...(result.plugin_id ? { plugin_id: result.plugin_id } : {}),
          reason: result.status,
        }).catch((error) => console.warn("[PLUGIN EVENT] Could not record rejection:", error.code || error.name));
        return res.status(failure[0]).json({ success: false, code: result.status, message: failure[1] });
      }
      return successResponse(res, result, "Plugin activation approved.");
    } catch (error) { return next(error); }
  };
}

const guards = [requireActivationTransport, pluginActivationIpLimiter];
router.post("/activate", ...guards, activationHandler(activationSchema));
// Existing Windows clients accept an immediate approval on their registered device.
router.post("/activate/request-otp", ...guards, activationHandler(requestSchema, true));
router.post("/activate/verify-otp", ...guards, (req, res) =>
  res.status(410).json({ success: false, message: "Restart activation with the updated installer." }));

export default router;
