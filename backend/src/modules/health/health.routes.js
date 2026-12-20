import { Router } from 'express';
import { createHealthController } from './health.controller.js';

export function createHealthRoutes(deps) {
  const router = Router();
  const controller = createHealthController(deps);
  router.get('/', controller.live);
  router.get('/ready', controller.ready);
  return router;
}
