import pino from "pino";
import { env } from "../config/env.js";

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: process.env.SERVICE_NAME ?? "pmma-social" },
  redact: {
    paths: ["*.access_token", "*.accessToken", "*.apiKey", "*.password", "*.token", "req.headers.cookie", "req.headers.authorization"],
    censor: "[redacted]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
