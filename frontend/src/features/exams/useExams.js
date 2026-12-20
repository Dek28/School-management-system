import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { readExams } from './localExams.js';

/** The downloaded academic structure, examinations and papers, kept up to date. */
export function useExams() {
  const { db } = useOffline();
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(() => readExams(db)).subscribe({ next: setData, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);
  return data;
}
