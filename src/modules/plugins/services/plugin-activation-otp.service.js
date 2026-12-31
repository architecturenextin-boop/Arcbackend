import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { prisma } from "../../../config/db.js";
import { config } from "../../../config/env.js";
import { consumeStudentActivationAttempt } from "../middlewares/plugin-activation.middleware.js";
import { hashLicenseKey } from "../utils/plugin-license-key.js";
import { bindPluginDevice, hashDeviceId, lockPluginLicense } from "./plugin-license.service.js";
import { enqueuePluginEvent, PluginEventType } from "../events/plugin-events.js";
import { protectEventOtp } from "../utils/plugin-otp-payload.js";
import { processPluginEvent } from "../workers/plugin-event.worker.js";
import { studentPluginWhere } from "./plugin-access.service.js";

const OTP_TTL_SECONDS = 300;
const eligible = { plugin: { published: true }, user: { role: "STUDENT", is_verified: true } };

function otpHash(challengeId, otp) {
  return createHmac("sha256", config.pluginLicenseSecret)
    .update("plugin-otp:" + challengeId + ":" + otp).digest("hex");
}

export async function requestPluginOtp(input, { registeredOnly = false } = {}) {
  const where = { ...eligible, activation_key_hash: hashLicenseKey(input.activation_key) };
  const license = await prisma.pluginCatalogLicense.findFirst({ where, select: { id: true, user_id: true, plugin_id: true } });
  if (!license || (input.plugin_id && input.plugin_id !== license.plugin_id)) {
    return { status: "INVALID_LICENSE" };
  }
  where.plugin = studentPluginWhere(license.user_id);
  if (!await consumeStudentActivationAttempt(license.user_id)) return { status: "RATE_LIMIT", plugin_id: license.plugin_id };

  const deviceHash = hashDeviceId(input.device_id);
  const result = await prisma.$transaction(async (tx) => {
    await lockPluginLicense(tx, license.id);
    const current = await tx.pluginCatalogLicense.findFirst({
      where: { ...where, id: license.id }, include: { user: { select: { email: true } } },
    });
    if (!current) return { status: "INVALID_LICENSE" };
    if (current.device_id_hash) {
      if (current.device_id_hash !== deviceHash) return { status: "DEVICE_MISMATCH" };
      const approval = await bindPluginDevice(tx, { ...where, id: license.id }, deviceHash, input.device_name, input.operating_system);
      if (approval.status === "ACTIVATED") {
        await enqueuePluginEvent(tx, PluginEventType.ACTIVATION_COMPLETED, {
          license_id: license.id, plugin_id: license.plugin_id, user_id: license.user_id, newly_registered: false,
        });
      }
      return approval;
    }

    // A key-only client cannot display a code or complete a new registration.
    if (registeredOnly) return { status: "UPDATE_REQUIRED" };
    const existing = await tx.pluginActivationChallenge.findUnique({ where: { license_id: license.id } });
    if (existing && Date.now() - existing.created_at.getTime() < 60000) return { status: "RATE_LIMIT" };
    const id = randomUUID();
    const otp = String(randomInt(0, 1000000)).padStart(6, "0");
    await tx.pluginActivationChallenge.deleteMany({ where: { license_id: license.id } });
    await tx.pluginActivationChallenge.create({ data: {
      id, license_id: license.id, otp_hash: otpHash(id, otp), email: current.user.email,
      device_id_hash: deviceHash, device_name: input.device_name, operating_system: input.operating_system,
      expires_at: new Date(Date.now() + OTP_TTL_SECONDS * 1000),
    } });
    // The delivery event and challenge commit together. Give the request a short head start
    // to report the initial delivery outcome, then allow workers to recover interrupted requests.
    const event = await enqueuePluginEvent(tx, PluginEventType.OTP_REQUESTED, {
      challenge_id: id, license_id: license.id, plugin_id: license.plugin_id,
      user_id: license.user_id, encrypted_otp: protectEventOtp(id, otp),
    }, new Date(Date.now() + 10000));
    return { status: "OTP_REQUIRED", event_id: event.id, challenge_id: id };
  });
  if (result.status !== "OTP_REQUIRED") return { ...result, plugin_id: license.plugin_id };

  const delivery = await processPluginEvent(result.event_id, false);
  if (delivery && !delivery.delivered) return { status: "DELIVERY_FAILED", plugin_id: license.plugin_id };
  if (!delivery) {
    const event = await prisma.pluginEvent.findUnique({ where: { id: result.event_id }, select: { status: true } });
    if (!event || ["FAILED", "SKIPPED"].includes(event.status)) return { status: "DELIVERY_FAILED", plugin_id: license.plugin_id };
  }
  return { status: "OTP_REQUIRED", plugin_id: license.plugin_id, challenge_id: result.challenge_id, expires_in: OTP_TTL_SECONDS };
}

export async function verifyPluginOtp(input) {
  const existing = await prisma.pluginActivationChallenge.findUnique({
    where: { id: input.challenge_id }, include: { license: { select: { user_id: true, plugin_id: true } } },
  });
  if (!existing || (input.plugin_id && input.plugin_id !== existing.license.plugin_id)) {
    return { status: "INVALID_OTP" };
  }
  if (!await consumeStudentActivationAttempt(existing.license.user_id)) return { status: "RATE_LIMIT", plugin_id: existing.license.plugin_id };

  const verification = await prisma.$transaction(async (tx) => {
    await lockPluginLicense(tx, existing.license_id);
    const challenge = await tx.pluginActivationChallenge.findFirst({
      where: { id: input.challenge_id, license: { device_id_hash: null } },
    });
    if (!challenge || challenge.consumed_at || challenge.expires_at <= new Date() || challenge.attempts >= 5) {
      return { status: "INVALID_OTP" };
    }
    if (hashDeviceId(input.device_id) !== challenge.device_id_hash) return { status: "DEVICE_MISMATCH" };
    const valid = timingSafeEqual(Buffer.from(challenge.otp_hash, "hex"), Buffer.from(otpHash(challenge.id, input.otp), "hex"));
    if (!valid) {
      await tx.pluginActivationChallenge.update({ where: { id: challenge.id }, data: { attempts: { increment: 1 } } });
      return { status: "INVALID_OTP" };
    }
    const result = await bindPluginDevice(tx, {
      ...eligible, id: challenge.license_id, plugin_id: existing.license.plugin_id, plugin: studentPluginWhere(existing.license.user_id),
      user: { ...eligible.user, email: challenge.email },
    }, challenge.device_id_hash, challenge.device_name, challenge.operating_system);
    await tx.pluginActivationChallenge.update({ where: { id: challenge.id }, data: { consumed_at: new Date() } });
    if (result.status === "ACTIVATED") {
      await enqueuePluginEvent(tx, PluginEventType.ACTIVATION_COMPLETED, {
        license_id: challenge.license_id, challenge_id: challenge.id,
        user_id: existing.license.user_id, plugin_id: existing.license.plugin_id, newly_registered: result.newly_registered,
      });
    }
    return result;
  });
  return { ...verification, plugin_id: existing.license.plugin_id };
}
