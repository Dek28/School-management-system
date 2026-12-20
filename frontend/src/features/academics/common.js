import { api } from '../../services/apiClient.js';

export const fmtDay = (d) =>
  d
    ? new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, {
        timeZone: 'UTC',
        dateStyle: 'medium',
      })
    : '';

export const KIND_LABEL = {
  TERM: 'Term',
  SEMESTER: 'Semester',
  EXAM_PERIOD: 'Examination period',
  HOLIDAY: 'Holiday',
};

export const YEAR_BADGE = {
  PLANNED: { tone: 'neutral', label: 'Planned' },
  ACTIVE: { tone: 'success', label: 'Active' },
  CLOSED: { tone: 'paused', label: 'Closed' },
};

export const post = (path, body) => api(`/academics${path}`, { method: 'POST', body });
export const patch = (path, body) => api(`/academics${path}`, { method: 'PATCH', body });
export const put = (path, body) => api(`/academics${path}`, { method: 'PUT', body });

export const opts = (rows, label) => rows.map((r) => ({ value: r.id, label: label(r) }));
