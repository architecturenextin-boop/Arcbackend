import { prisma } from "../../../config/db.js";
import { claimPluginEvent, finishPluginEvent, PluginEventType, retryPluginEvent } from "../events/plugin-events.js";

const MAX_ATTEMPTS = 5;
const POLL_MS = 1000;

export async function processPluginEvent(eventId = null, retryOnFailure = true) {
  const event = await claimPluginEvent(eventId);
  if (!event) return null;

  try {
    // Retire queued codes from earlier releases. finishPluginEvent strips the encrypted code.
    if (event.type === "activation.otp_requested") {
      await prisma.$transaction(async (tx) => {
        const skipped = await finishPluginEvent(event, "SKIPPED", null, tx);
        if (skipped.count && event.payload.challenge_id) {
          await tx.pluginActivationChallenge.deleteMany({ where: { id: event.payload.challenge_id } });
        }
      });
      return { status: "SKIPPED", delivered: false };
    }
    if (event.attempts > MAX_ATTEMPTS) throw new Error("Retry limit exceeded");
    if (!Object.values(PluginEventType).includes(event.type)) throw new Error("Unknown plugin event type");
    const status = "COMPLETED";
    await finishPluginEvent(event, status);
    console.log(`[PLUGIN EVENT] ${event.type} ${event.id}`);
    return { status, delivered: true };
  } catch (error) {
    const reason = "Event processing failed";
    if (retryOnFailure && event.attempts < MAX_ATTEMPTS) {
      await retryPluginEvent(event, reason);
      return { status: "PENDING", delivered: false };
    }
    await finishPluginEvent(event, "FAILED", reason);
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
