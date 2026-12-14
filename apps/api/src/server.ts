import { existsSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/db.js";
import { buildApp } from "./app.js";
import { bootstrap } from "./bootstrap.js";
import { ensureAutomationRules } from "./jobs/automation.js";
import { limitImageProcessing } from "./lib/resources.js";

process.env.SERVICE_NAME = "pmma-api";
limitImageProcessing();

async function main() {
  await bootstrap();
  await ensureAutomationRules();
  const app = await buildApp();

  if (env.WEB_DIST && existsSync(env.WEB_DIST)) {
    const root = path.resolve(env.WEB_DIST);
    await app.register(fastifyStatic, { root, wildcard: false });
    // SPA fallback: any non-API GET returns index.html.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/") && !req.url.startsWith("/media/")) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "not_found", message: "Route not found" });
    });
  }

  await app.listen({ port: env.PORT, host: env.HOST });
  logger.info({ port: env.PORT, metaMode: env.META_MODE }, "api listening");

  const shutdown = async (sig: string) => {
    logger.info({ sig }, "api shutting down");
    await app.close().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  logger.fatal({ err }, "api failed to start");
  process.exit(1);
});
