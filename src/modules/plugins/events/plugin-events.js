import { randomUUID } from "node:crypto";
import { prisma } from "../../../config/db.js";

export const PluginEventType = Object.freeze({
  CREATED: "plugin.created",
  DOWNLOADED: "plugin.downloaded",
  LICENSE_GENERATED: "license.generated",
  OTP_REQUESTED: "activation.otp_requested",
  ACTIVATION_COMPLETED: "activation.completed",
  ACTIVATION_REJECTED: "activation.rejected",
  DEVICE_RESET: "activation.device_reset",
});

// Use the transaction client for events that must commit with a catalog or license change.
export function enqueuePluginEvent(db, type, payload, availableAt = new Date()) {
  return db.pluginEvent.create({ data: { type, payload, available_at: availableAt } });
}

export async function claimPluginEvent(eventId = null) {
  const token = randomUUID();
  const [event] = await prisma.$queryRaw`
    /* plugin-event-poll */
    WITH candidate AS (
      SELECT id FROM plugin_events
      WHERE ((status = 'PENDING' AND (available_at <= CURRENT_TIMESTAMP OR id = ${eventId}::uuid))
        OR (status = 'PROCESSING' AND lease_until <= CURRENT_TIMESTAMP))
        AND (${eventId}::uuid IS NULL OR id = ${eventId}::uuid)
      ORDER BY available_at, created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE plugin_events AS event SET status = 'PROCESSING', attempts = attempts + 1,
      claim_token = ${token}::uuid, lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
    FROM candidate WHERE event.id = candidate.id
    RETURNING event.*
  `;
  return event || null;
}

export function publicEventPayload(payload) {
  const { encrypted_otp, ...metadata } = payload;
  return metadata;
}

export async function finishPluginEvent(event, status, error = null, db = prisma) {
  return db.pluginEvent.updateMany({
    where: { id: event.id, claim_token: event.claim_token, status: "PROCESSING" },
    data: {
      status, last_error: error, lease_until: null, claim_token: null,
      completed_at: new Date(), payload: publicEventPayload(event.payload),
    },
  });
}

export async function retryPluginEvent(event, error) {
  return prisma.pluginEvent.updateMany({
    where: { id: event.id, claim_token: event.claim_token, status: "PROCESSING" },
    data: {
      status: "PENDING", last_error: error, lease_until: null, claim_token: null,
      available_at: new Date(Date.now() + Math.min(30000, 1000 * 2 ** event.attempts)),
    },
  });
}
