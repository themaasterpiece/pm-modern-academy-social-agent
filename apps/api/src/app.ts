import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import multipart from "@fastify/multipart";
import { ZodError } from "zod";
import { env, isProd } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { AppError } from "./lib/errors.js";
import { loadSession } from "./auth/session.js";
import { resolveOrg, runInOrg } from "./auth/org.js";
import { authRoutes } from "./routes/auth.js";
import { userRoutes } from "./routes/users.js";
import { schoolRoutes } from "./routes/school.js";
import { mediaRoutes, publicMediaRoutes } from "./routes/media.js";
import { postRoutes } from "./routes/posts.js";
import { calendarRoutes } from "./routes/calendar.js";
import { studioRoutes } from "./routes/studio.js";
import { competitorRoutes } from "./routes/competitors.js";
import { metaRoutes } from "./routes/meta.js";
import { analyticsRoutes } from "./routes/analytics.js";
import { admissionRoutes, publicAdmissionRoutes } from "./routes/admissions.js";
import { automationRoutes } from "./routes/automation.js";
import { notificationRoutes } from "./routes/notifications.js";
import { publishingRoutes } from "./routes/publishing.js";
import { adminRoutes, orgPublicRoutes } from "./routes/orgs.js";
import { providerRoutes } from "./routes/providers.js";
import { falWebhookRoutes, proRoutes } from "./routes/pro.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { healthRoutes } from "./routes/health.js";
import { sandboxRoutes } from "./meta/sandbox.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: logger,
    trustProxy: env.TRUST_PROXY || isProd,
    bodyLimit: 2 * 1024 * 1024,
    disableRequestLogging: env.NODE_ENV === "test",
  });

  await app.register(helmet, {
    contentSecurityPolicy: false, // SPA is served by nginx with its own CSP header
    crossOriginResourcePolicy: { policy: "cross-origin" }, // Meta fetches public media
  });
  await app.register(cookie, { secret: env.SESSION_SECRET });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: "1 minute", allowList: (req) => req.url.startsWith("/__sandbox") || req.url.startsWith("/media/p/") });
  await app.register(multipart, { limits: { fileSize: 200 * 1024 * 1024, files: 30 } });

  app.addHook("onRequest", loadSession);
  app.addHook("onRequest", resolveOrg);
  app.addHook("preValidation", runInOrg);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "validation", message: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "), issues: err.issues });
    }
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: err.code, message: err.message, details: err.details });
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.code ?? "error", message: e.message });
    if (e.code === "P2025") return reply.code(404).send({ error: "not_found", message: "Record not found" });
    if (e.code === "P2002") return reply.code(409).send({ error: "conflict", message: "A record with these values already exists" });
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "internal", message: "Something went wrong. The error has been logged." });
  });

  await app.register(healthRoutes, { prefix: "/api/health" });
  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(userRoutes, { prefix: "/api/users" });
  await app.register(dashboardRoutes, { prefix: "/api/dashboard" });
  await app.register(schoolRoutes, { prefix: "/api" });
  await app.register(mediaRoutes, { prefix: "/api/media" });
  await app.register(postRoutes, { prefix: "/api/posts" });
  await app.register(calendarRoutes, { prefix: "/api/calendar" });
  await app.register(studioRoutes, { prefix: "/api/studio" });
  await app.register(competitorRoutes, { prefix: "/api/competitors" });
  await app.register(metaRoutes, { prefix: "/api/meta" });
  await app.register(analyticsRoutes, { prefix: "/api/analytics" });
  await app.register(admissionRoutes, { prefix: "/api" });
  await app.register(automationRoutes, { prefix: "/api" });
  await app.register(notificationRoutes, { prefix: "/api" });
  await app.register(publishingRoutes, { prefix: "/api/publishing" });
  await app.register(providerRoutes, { prefix: "/api/providers" });
  await app.register(proRoutes, { prefix: "/api/pro" });
  await app.register(falWebhookRoutes, { prefix: "/api/webhooks" });
  await app.register(orgPublicRoutes, { prefix: "/api/org" });
  await app.register(adminRoutes, { prefix: "/api/admin" });
  await app.register(publicMediaRoutes);
  await app.register(publicAdmissionRoutes);
  if (env.META_MODE === "sandbox") await app.register(sandboxRoutes, { prefix: "/__sandbox" });

  return app as unknown as FastifyInstance;
}
