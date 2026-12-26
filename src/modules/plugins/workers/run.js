import { prisma } from "../../../config/db.js";
import { startPluginEventWorker } from "./plugin-event.worker.js";

await prisma.$connect();
const stop = startPluginEventWorker();
console.log("Plugin event worker started.");

async function shutdown() {
  await stop();
  await prisma.$disconnect();
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
