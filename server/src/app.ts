import cors from "cors";
import express, { type Express } from "express";
import { LIMITS, type Config } from "./config.js";
import type { Services } from "./container.js";
import { errorHandler, requestContext, requireJsonBody, routeNotFound } from "./http/middleware.js";
import { ingestRoutes } from "./http/routes/ingest.js";
import { itemsRoutes } from "./http/routes/items.js";
import { queryRoutes } from "./http/routes/query.js";
import type { Logger } from "./logger.js";

/** Builds the Express app without starting it, so tests can drive it in-process. */
export function createApp(config: Config, logger: Logger, services: Services): Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(requestContext(logger));
  app.use(cors({ origin: config.WEB_ORIGIN, exposedHeaders: ["X-Request-ID", "Location"] }));
  app.use(requireJsonBody);
  app.use(express.json({ limit: LIMITS.jsonBodyBytes }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use(ingestRoutes(services.ingest));
  app.use(itemsRoutes(services.items));
  app.use(queryRoutes(services.answers, config.TOP_K));

  app.use(routeNotFound);
  app.use(errorHandler);
  return app;
}
