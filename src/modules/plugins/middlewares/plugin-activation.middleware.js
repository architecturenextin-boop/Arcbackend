import { setTimeout as delay } from "node:timers/promises";
import { config } from "../../../config/env.js";
import { prisma } from "../../../config/db.js";
import { errorResponse } from "../../../utils/response.js";

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRANSACTION_RETRIES = 10;

export function requireActivationTransport(req, res, next) {
  res.set("Cache-Control", "no-store");
  const production = config.nodeEnv === "production" || Boolean(process.env.VERCEL);
  const trustedVercelHttps = process.env.VERCEL === "1" && req.get("x-forwarded-proto") === "https";
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);

  if (!req.secure && !trustedVercelHttps && (production || !loopback)) {
    return errorResponse(res, "HTTPS is required for plugin activation.", 403);
  }
  if (!config.pluginLicenseSecret || (production && config.pluginLicenseSecret.length < 32)) {
    return errorResponse(res, "Plugin activation authentication is not configured.", 503);
  }
  return next();
}

async function recordAttempt(tx, userId) {
  const where = { user_id: userId };
  const counter = tx.pluginActivationRateLimit;
  const current = await counter.findUnique({ where });
  const now = new Date();

  if (!current) {
    await counter.create({ data: { user_id: userId, window_started_at: now, attempts: 1 } });
    return true;
  }
  if (now.getTime() - current.window_started_at.getTime() >= WINDOW_MS) {
    await counter.update({ where, data: { window_started_at: now, attempts: 1 } });
    return true;
  }
  if (current.attempts > MAX_ATTEMPTS) return false;

  const updated = await counter.update({ where, data: { attempts: { increment: 1 } } });
  return updated.attempts <= MAX_ATTEMPTS;
}

export async function consumeStudentActivationAttempt(userId) {
  for (let retry = 0; ; retry++) {
    try {
      return await prisma.$transaction((tx) => recordAttempt(tx, userId), { isolationLevel: "Serializable" });
    } catch (error) {
      // Simultaneous requests can conflict on the first insert or a later increment.
      if (!["P2002", "P2034"].includes(error.code) || retry >= MAX_TRANSACTION_RETRIES) throw error;
      await delay(Math.random() * Math.min(100, 5 * 2 ** retry));
    }
  }
}
