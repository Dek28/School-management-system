import { sendOk } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { createHealthService } from './health.service.js';

export function createHealthController(deps) {
  const service = createHealthService(deps);

  return {
    // Liveness: the process is up. Never touches the database.
    live: (_req, res) => sendOk(res, service.liveness()),

    // Readiness: the process can serve traffic, i.e. the database answers in time.
    ready: async (_req, res, next) => {
      try {
        const result = await service.readiness();
        if (!result.ready) {
          throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Service not ready', result);
        }
        sendOk(res, result);
      } catch (err) {
        next(err);
      }
    },
  };
}
