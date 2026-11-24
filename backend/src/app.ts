import { randomUUID } from "node:crypto";
import cors from "cors";
import express, { Router, type Express, type Response } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Container } from "./container.js";
import { createErrorHandler, notFoundHandler } from "./infra/http/errorHandler.js";
import { HealthController, healthRoutes } from "./modules/health/index.js";
import { originCheck } from "./shared/http/originCheck.js";
import { requestId } from "./shared/http/requestId.js";

/**
 * Builds the Express app. It never listens, so tests drive it with Supertest. The versioned API router is passed in
 * (see src/api.ts), which keeps the probes and middleware testable without a database.
 */
export function createApp(container: Pick<Container, "env" | "logger" | "health">, apiRouter: Router = Router()): Express {
  const { env, logger } = container;
  const app = express();
  app.disable("x-powered-by");
  // Client IPs (login throttling) come from X-Forwarded-For only behind a proxy the operator controls.
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => {
        const id: unknown = (res as Response).locals["requestId"];
        return typeof id === "string" ? id : randomUUID();
      },
      autoLogging: { ignore: (req) => (req.url ?? "").startsWith("/health") },
    }),
  );
  app.use(helmet());
  if (env.CORS_ORIGIN) app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(express.json({ limit: "100kb" }));

  // Probes live outside /api/v1 so they stay stable across API versions.
  app.use("/health", healthRoutes(new HealthController(container.health)));

  app.use("/api/v1", originCheck(env.CORS_ORIGIN), apiRouter);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
