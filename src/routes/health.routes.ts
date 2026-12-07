import { Router } from "express";
import * as healthController from "../controllers/health.controller.js";

// Infrastructure routes: no version, no authentication (the metrics have their own token).
// GET /health (week 2) stays as it is for the old clients.
export const healthRoutes = Router();

healthRoutes.get("/health/live", healthController.live);
healthRoutes.get("/health/ready", healthController.ready);
healthRoutes.get("/metrics", healthController.metrics);
