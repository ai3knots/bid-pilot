import { pino, type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { getContext } from "../../shared/domain/context.js";

export type { Logger };

/**
 * Everything that could carry a secret is redacted before it reaches a log line. Pino's wildcard matches one
 * level, so deeper paths are listed too. Tokens must never be logged (project rule).
 */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "token",
  "password",
  "passwordHash",
  "ciphertext",
  "authorization",
  "cookie",
  "*.token",
  "*.password",
  "*.passwordHash",
  "*.ciphertext",
  "*.authorization",
  "*.cookie",
  "*.*.token",
  "*.*.password",
  "*.*.authorization",
  "*.*.ciphertext",
  "FLN_TOKEN",
  "INGEST_FLN_TOKEN",
  "DATABASE_URL",
  "REDIS_URL",
  "*.FLN_TOKEN",
  "*.INGEST_FLN_TOKEN",
  "*.DATABASE_URL",
  "*.REDIS_URL",
];

export interface LoggerConfig {
  level: string;
  service: string;
  pretty?: boolean;
  /** Tests pass a stream to capture output. */
  destination?: DestinationStream;
}

export function createLogger(config: LoggerConfig): Logger {
  const options: LoggerOptions = {
    level: config.level,
    base: { service: config.service },
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    mixin: () => getContext() ?? {},
    timestamp: pino.stdTimeFunctions.isoTime,
  };
  if (config.pretty && !config.destination) {
    return pino({ ...options, transport: { target: "pino-pretty", options: { colorize: true } } });
  }
  return config.destination ? pino(options, config.destination) : pino(options);
}
