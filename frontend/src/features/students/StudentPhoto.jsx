import { useEffect, useState } from 'react';
import { apiBlob } from '../../services/apiClient.js';

/**
 * A student's (or, with `base`, a staff member's) photograph, fetched with the session (an <img> cannot send the bearer token) and
 * shown from a temporary object URL. Falls back to initials.
 */
export function StudentPhoto({
  student,
  base = '/students',
  version = 0,
  size = 'size-16',
  className = '',
}) {
  const [url, setUrl] = useState(null);
  const has = student.hasPhoto;

  useEffect(() => {
    if (!has) {
      setUrl(null);
      return undefined;
    }
    let live = true;
    let objectUrl = null;
    apiBlob(`${base}/${student.id}/photo`)
      .then((blob) => {
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => live && setUrl(null));
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [base, student.id, has, version]);

  const initials = `${student.firstName?.[0] ?? ''}${student.lastName?.[0] ?? ''}`.toUpperCase();
  return url ? (
    <img
      src={url}
      alt={`Photograph of ${student.firstName} ${student.lastName}`}
      className={`${size} shrink-0 rounded-full object-cover ${className}`}
    />
  ) : (
    <span
      aria-hidden="true"
      className={`${size} inline-flex shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-semibold text-primary ${className}`}
    >
      {initials}
    </span>
  );
}
