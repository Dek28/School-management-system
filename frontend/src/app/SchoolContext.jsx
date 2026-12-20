import { createContext, useContext } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { useCachedApi } from '../hooks/useCachedApi.js';

const SchoolContext = createContext(null);

/**
 * Active school's shell data (name, logo, branding, enabled modules) from GET /school.
 * The shell mounts this with `key={activeSchoolId}`, so switching school reloads it.
 */
export function SchoolProvider({ children }) {
  const { me } = useAuth();
  const enabled = Boolean(me?.activeSchool) && me.permissions.includes('school.read');
  // Cached locally so the shell keeps the school's name and logo when offline.
  const state = useCachedApi(enabled ? '/school' : null, 'school');
  return (
    <SchoolContext.Provider value={enabled ? state.data : null}>{children}</SchoolContext.Provider>
  );
}

export const useSchool = () => useContext(SchoolContext);
