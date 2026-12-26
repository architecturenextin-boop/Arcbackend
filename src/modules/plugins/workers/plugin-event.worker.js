import { prisma } from "../../../config/db.js";
import { config } from "../../../config/env.js";
import { sendEmail } from "../../../utils/mailer.js";
import { claimPluginEvent, finishPluginEvent, PluginEventType, retryPluginEvent } from "../events/plugin-events.js";
import { readEventOtp } from "../utils/plugin-otp-payload.js";
import { studentPluginWhere } from "../services/plugin-access.service.js";

const MAX_ATTEMPTS = 5;
const POLL_MS = 1000;

async function deliverOtp(payload) {
  if (!payload.user_id) return false;
  const challenge = await prisma.pluginActivationChallenge.findFirst({
    where: { id: payload.challenge_id, license: { user_id: payload.user_id, device_id_hash: null, plugin: studentPluginWhere(payload.user_id) } },
    include: { license: { include: { plugin: { select: { published: true } }, user: { select: { email: true, is_verified: true, role: true } } } } },
  });
  if (!challenge || challenge.consumed_at || challenge.expires_at <= new Date() ||
      !challenge.license.plugin.published || challenge.license.user.role !== "STUDENT" ||
      !challenge.license.user.is_verified || challenge.license.user.email !== challenge.email) {
    return false;
  }

  const otp = readEventOtp(challenge.id, payload.encrypted_otp);
  if (config.nodeEnv === "development" && !process.env.VERCEL) {
    console.log(`[PLUGIN ACTIVATION OTP] ${otp} (challenge ${challenge.id})`);
    return true;
  }
  const result = config.smtpUser && config.smtpPass && await sendEmail({
    to: challenge.email,
    subject: "ArchitectureNext plugin activation code",
    text: `Your plugin activation code is ${otp}. It expires in 5 minutes.`,
  });
  if (!result?.success) throw new Error("OTP delivery failed");
  return true;
}

async function failEvent(event, reason) {
  await prisma.$transaction(async (tx) => {
    const finished = await finishPluginEvent(event, "FAILED", reason, tx);
    if (finished.count && event.type === PluginEventType.OTP_REQUESTED) {
      await tx.pluginActivationChallenge.deleteMany({
        where: { id: event.payload.challenge_id, consumed_at: null },
      });
    }
  });
}

// Claims are shared between the request path and standalone workers. Only one worker owns a lease.
export async function processPluginEvent(eventId = null, retryOnFailure = true) {
  const event = await claimPluginEvent(eventId);
  if (!event) return null;

  try {
    if (event.attempts > MAX_ATTEMPTS) throw new Error("Retry limit exceeded");
    if (!Object.values(PluginEventType).includes(event.type)) throw new Error("Unknown plugin event type");
    const delivered = event.type === PluginEventType.OTP_REQUESTED ? await deliverOtp(event.payload) : true;
    const status = delivered ? "COMPLETED" : "SKIPPED";
    await finishPluginEvent(event, status);
    console.log(`[PLUGIN EVENT] ${event.type} ${event.id}`);
    return { status, delivered };
  } catch (error) {
    // Do not persist exception messages that could include SMTP or database credentials.
    const reason = event.type === PluginEventType.OTP_REQUESTED ? "OTP delivery failed" : "Event processing failed";
    if (retryOnFailure && event.attempts < MAX_ATTEMPTS) {
      await retryPluginEvent(event, reason);
      return { status: "PENDING", delivered: false };
    }
    await failEvent(event, reason);
    console.warn(`[PLUGIN EVENT FAILED] ${event.type} ${event.id}`);
    return { status: "FAILED", delivered: false };
  }
}

export function startPluginEventWorker() {
  let stopped = false;
  let timer;
  let active;

  async function poll() {
    try {
      for (let index = 0; index < 20 && !stopped; index++) {
        if (!await processPluginEvent()) break;
      }
    } catch (error) {
      console.warn("[PLUGIN EVENT WORKER] Queue temporarily unavailable:", error.code || error.name);
    } finally {
      if (!stopped) timer = setTimeout(run, POLL_MS);
    }
  }

  function run() { active = poll(); }
  run();
  return async function stop() {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
