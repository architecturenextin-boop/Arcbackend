import { PrismaClient } from "@prisma/client";

const development = process.env.NODE_ENV === "development";

export const prisma = new PrismaClient({
  log: development ? [{ level: "query", emit: "event" }, "error", "warn"] : ["error"],
});

if (development) {
  prisma.$on("query", ({ query }) => {
    // The worker polls continuously; retain other query logs and keep activation codes visible.
    if (!query.includes("/* plugin-event-poll */")) console.log("prisma:query " + query);
  });
}
