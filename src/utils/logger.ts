/**
 * src/utils/logger.ts
 *
 * Pino logger instance shared across the entire app.
 * Structured JSON in production, pretty-printed in dev.
 */

import pino from "pino";
import { config } from "../config";

export const logger = pino({
  level: config.LOG_LEVEL ?? "info",
  transport:
    config.NODE_ENV !== "production"
      ? { target: "pino-pretty", options: { colorize: true } }
      : undefined,
});