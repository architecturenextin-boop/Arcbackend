import { Router } from "express";
import { z } from "zod";
import { pluginActivationIpLimiter } from "../../../middlewares/rate-limit.middleware.js";
import { requireActivationTransport } from "../middlewares/plugin-activation.middleware.js";
import { requestPluginOtp, verifyPluginOtp } from "../services/plugin-activation-otp.service.js";
import { successResponse } from "../../../utils/response.js";
import { prisma } from "../../../config/db.js";
import { enqueuePluginEvent, PluginEventType } from "../events/plugin-events.js";

const router = Router();
const deviceId = z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9_.:{}-]+$/);
// Previous OTP installers infer the plugin from the key and check the response ID.
const pluginId = z.string().uuid().toLowerCase();
const requestSchema = z.object({
  plugin_id: pluginId.optional(),
  activation_key: z.string().trim().toUpperCase().regex(/^ARCH-(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/),
  device_id: deviceId,
  device_name: z.string().trim().min(1).max(120),
  operating_system: z.string().trim().min(1).max(120),
}).strict();
const verifySchema = z.object({ plugin_id: pluginId.optional(), challenge_id: z.string().uuid(), otp: z.string().regex(/^\d{6}$/), device_id: deviceId });

const failures = {
  UPDATE_REQUIRED: [426, "Use the email verification installer to register this device."],
  INVALID_LICENSE: [403, "The activation key is invalid for this plugin or account."],
  DEVICE_MISMATCH: [409, "This plugin license or confirmation request belongs to another device."],
  RATE_LIMIT: [429, "Too many attempts. Please wait before trying again."],
  INVALID_OTP: [403, "Invalid, expired or already used confirmation code."],
  DELIVERY_FAILED: [503, "The confirmation code could not be delivered."],
};

function activationHandler(schema, operation, message) {
  return async (req, res, next) => {
    try {
      const input = schema.parse(req.body);
      const result = await operation(input);
      const failure = failures[result.status];
      if (failure) {
        await enqueuePluginEvent(prisma, PluginEventType.ACTIVATION_REJECTED, {
          ...(result.plugin_id ? { plugin_id: result.plugin_id } : {}),
          ...(input.challenge_id ? { challenge_id: input.challenge_id } : {}),
          reason: result.status,
        }).catch((error) => console.warn("[PLUGIN EVENT] Could not record rejection:", error.code || error.name));
        return res.status(failure[0]).json({ success: false, code: result.status, message: failure[1] });
      }
      return successResponse(res, result, result.status === "ACTIVATED" ? "Plugin activation approved." : message);
    } catch (error) { return next(error); }
  };
}

router.post("/activate/request-otp", requireActivationTransport, pluginActivationIpLimiter,
  activationHandler(requestSchema, requestPluginOtp, "Confirmation code requested."));
router.post("/activate/verify-otp", requireActivationTransport, pluginActivationIpLimiter,
  activationHandler(verifySchema, verifyPluginOtp, "Plugin activation approved."));
router.post("/activate", requireActivationTransport, pluginActivationIpLimiter,
  activationHandler(requestSchema.extend({ plugin_id: pluginId }),
    input => requestPluginOtp(input, { registeredOnly: true }), "Plugin activation approved."));

export default router;
