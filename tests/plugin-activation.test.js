import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { config } from "../src/config/env.js";
import { registerHooks } from "node:module";
import { createLicenseKey, readLicenseKey } from "../src/modules/plugins/utils/plugin-license-key.js";

// Isolate the HTTP routes and worker from any configured database.
const dbUrl = new URL("../src/config/db.js", import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (url !== dbUrl) return nextLoad(url, context);
    return { format: "module", shortCircuit: true, source: "export const prisma = {};" };
  },
});
const { prisma } = await import(dbUrl);
const { default: routes } = await import("../src/modules/plugins/routes/plugin-activation.routes.js");
const { processPluginEvent } = await import("../src/modules/plugins/workers/plugin-event.worker.js");
hooks.deregister();

test("plugin activation binds one device without email and limits legacy clients to repeat installs", async (t) => {
  // All database calls stay inside the fixture, including rate limits and event writes.
  const previousSecret = config.pluginLicenseSecret;
  config.pluginLicenseSecret = randomUUID();
  t.after(() => { config.pluginLicenseSecret = previousSecret; });
  const license = { id: randomUUID(), plugin_id: randomUUID(), user_id: randomUUID(),
    ...createLicenseKey(), device_id_hash: null };
  const input = { activation_key: readLicenseKey(license), device_id: "computer-A",
    device_name: "Laptop", operating_system: "Windows" };
  const request = { ...input, plugin_id: license.plugin_id };
  const events = [];
  let access = true;
  let attempts = 0;
  const licenses = {
    findFirst: async ({ where }) => {
      if (where.activation_key_hash !== license.activation_key_hash) return null;
      if (where.id) {
        assert.ok(where.plugin.course.is.enrollments.some);
        assert.ok(where.plugin.course.is.payments.some);
        if (!access) return null;
      }
      return { ...license };
    },
    updateMany: async ({ where, data }) => {
      if (license.device_id_hash !== where.device_id_hash) return { count: 0 };
      Object.assign(license, data);
      return { count: 1 };
    },
  };
  const saveEvent = async ({ data }) => events.push(data);
  const tx = {
    pluginCatalogLicense: licenses,
    pluginActivationRateLimit: {
      findUnique: async () => ({ window_started_at: new Date(), attempts }),
      update: async () => ({ attempts: ++attempts }),
    },
    pluginEvent: { create: saveEvent },
    $queryRaw: async () => [],
  };
  Object.assign(prisma, tx, { $transaction: async callback => callback(tx) });

  const app = express();
  app.use(express.json(), routes);
  app.use((error, req, res, next) => res.status(error.name === "ZodError" ? 400 : 500).send(error.message));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const post = (body, suffix = "") => fetch("http://127.0.0.1:" + server.address().port + "/activate" + suffix, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const legacy = () => post(input, "/request-otp");
  assert.equal((await post(input)).status, 400);
  assert.equal((await legacy()).status, 426);
  assert.equal((await post({ ...request, plugin_id: randomUUID() })).status, 403);
  assert.equal((await post({ ...request, activation_key: readLicenseKey(createLicenseKey()) })).status, 403);
  access = false;
  assert.equal((await post(request)).status, 403);
  access = true;
  assert.equal(license.device_id_hash, null);

  const approved = await post(request);
  assert.equal(approved.status, 200);
  const { data } = await approved.json();
  assert.equal(data.status, "ACTIVATED");
  assert.equal(data.plugin_id, license.plugin_id);
  assert.equal(data.newly_registered, true);
  assert.equal((await (await legacy()).json()).data.newly_registered, false);
  assert.equal((await post({ ...request, device_id: "computer-B" })).status, 409);
  assert.equal((await post({}, "/verify-otp")).status, 410);

  license.device_id_hash = null;
  assert.equal((await legacy()).status, 426);
  const results = await Promise.all(["computer-B", "computer-C"].map(device_id => post({ ...request, device_id })));
  assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
  assert.equal((await post(request)).status, 409);
  assert.equal((await post(request)).status, 429);
  assert.equal(events.filter(event => event.payload.newly_registered).length, 2);
  assert.ok(events.every(event => !event.type.includes("otp")));
});

test("queued plugin codes are skipped, scrubbed and retired", async (t) => {
  const challenge_id = randomUUID();
  const payload = { challenge_id, encrypted_otp: "old-code" };
  prisma.$queryRaw = async () => [{ type: "activation.otp_requested", payload, id: randomUUID() }];
  let retired;
  let saved;
  prisma.$transaction = async callback => callback({
    pluginEvent: { updateMany: async ({ data }) => { saved = data; return { count: 1 }; } },
    pluginActivationChallenge: { deleteMany: async ({ where }) => { retired = where.id; } },
  });
  await processPluginEvent();
  assert.equal(saved.status, "SKIPPED");
  assert.equal(saved.payload.encrypted_otp, undefined);
  assert.equal(retired, challenge_id);
});
