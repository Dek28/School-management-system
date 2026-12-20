import { useEffect, useState } from 'react';
import { apiGet } from '../services/apiClient.js';

/** Checks liveness and database readiness once on mount. */
export function useApiStatus() {
  const [state, setState] = useState({ loading: true, api: null, database: null, error: null });

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        await apiGet('/health', { signal: controller.signal });
      } catch (err) {
        if (controller.signal.aborted) return;
        setState({ loading: false, api: 'down', database: 'unknown', error: err.message });
        return;
      }
      try {
        await apiGet('/health/ready', { signal: controller.signal });
        setState({ loading: false, api: 'up', database: 'up', error: null });
      } catch (err) {
        if (controller.signal.aborted) return;
        setState({ loading: false, api: 'up', database: 'down', error: err.message });
      }
    })();
    return () => controller.abort();
  }, []);

  return state;
}
